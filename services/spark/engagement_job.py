"""Engagement analytics over creators' posts, as a Spark job.

Reads   frontend/.data/lake/raw/posts.parquet      (written by `npm run lake:export`)
Writes  frontend/.data/lake/shared/<table>/        (the app's Data page queries these)

  creator_daily      posts, views, likes and a 7-day moving average for every creator and day
  post_anomalies     posts whose views or like rate are far from that creator's own normal
  creator_segments   creators grouped by reach, engagement, consistency and frequency (k-means)

`--synthetic N` generates N posts instead, with 2% of them given bought-looking views, and reports how many of those the
anomaly rule finds. Its tables start with `synthetic_`, so generated numbers are never mixed with real ones.
"""

import argparse
import os
import shutil
import sys
import time
from pathlib import Path

from pyspark.ml.clustering import KMeans
from pyspark.ml.feature import StandardScaler, VectorAssembler
from pyspark.sql import DataFrame, SparkSession, Window
from pyspark.sql import functions as F

LAKE = Path(__file__).resolve().parents[2] / "frontend" / ".data" / "lake"
MIN_POSTS = 8  # fewer posts than this say nothing about what is normal for a creator
THRESHOLD = 3.5  # usual cut-off for a modified z-score (Iglewicz & Hoaglin)
MAX_OUTPUT_ROWS = 2_000_000


def synthetic_posts(spark: SparkSession, rows: int, seed: int) -> DataFrame:
    """`rows` generated posts, 2% of them `planted` with 12 times their organic views. The same seed gives the same posts."""
    creators = max(20, min(5_000, rows // 200))
    return (
        spark.range(rows)
        .withColumn("c", (F.rand(seed) * creators).cast("int"))
        .withColumn("handle", F.format_string("@synthetic_%05d", "c"))
        .withColumn("platform", F.when(F.col("c") % 2 == 0, "X / Twitter").otherwise("YouTube"))
        .withColumn("post_id", F.col("id").cast("string"))
        .withColumn("posted_at", F.timestamp_seconds(F.lit(1_767_225_600) + F.rand(seed + 1) * 180 * 86_400))
        # Each creator has a stable typical reach and like rate; posts scatter around them.
        .withColumn("base", F.exp(F.lit(8.0) + F.pmod(F.xxhash64("c"), F.lit(1000)) / 1000 * 4))
        .withColumn("rate", F.lit(0.01) + F.pmod(F.xxhash64("c", F.lit(1)), F.lit(1000)) / 1000 * 0.06)
        .withColumn("planted", F.rand(seed + 2) < 0.02)
        .withColumn("organic", F.col("base") * F.exp(F.randn(seed + 3) * 0.35))
        .withColumn("views", (F.col("organic") * F.when(F.col("planted"), 12).otherwise(1)).cast("long"))
        .withColumn("likes", (F.col("organic") * F.col("rate") * F.exp(F.randn(seed + 4) * 0.2)).cast("long"))
        .withColumn("simulated", F.lit(True))
        .select("handle", "platform", "post_id", "posted_at", "views", "likes", "simulated", "planted")
    )


def creator_daily(posts: DataFrame) -> DataFrame:
    """Posts, views, likes, engagement and a 7-day average of views per post, for every creator and day with a post."""
    daily = posts.groupBy("handle", "platform", "simulated", F.to_date("posted_at").alias("day")).agg(
        F.count("*").alias("posts"), F.sum("views").alias("views"), F.sum("likes").alias("likes")
    )
    week = Window.partitionBy("handle", "platform").orderBy(F.unix_date("day")).rangeBetween(-6, 0)
    return daily.withColumn("engagement_pct", F.round(100 * F.col("likes") / F.col("views"), 3)).withColumn(
        "avg_views_per_post_7d", F.round(F.sum("views").over(week) / F.sum("posts").over(week), 1)
    )


def post_scores(posts: DataFrame) -> DataFrame:
    """Modified z-scores: distance from the creator's own median, in units of median absolute deviation."""
    by = ["handle", "platform"]
    x = posts.withColumn("log_views", F.log1p("views")).withColumn("like_rate", F.col("likes") / F.col("views"))
    mid = x.groupBy(*by).agg(
        F.count("*").alias("n"), F.median("log_views").alias("mid_views"), F.median("like_rate").alias("mid_rate")
    )
    x = x.join(mid, by).where(F.col("n") >= MIN_POSTS)
    spread = x.groupBy(*by).agg(
        F.median(F.abs(F.col("log_views") - F.col("mid_views"))).alias("mad_views"),
        F.median(F.abs(F.col("like_rate") - F.col("mid_rate"))).alias("mad_rate"),
    )

    def score(value: str, middle: str, mad: str):
        return F.when(F.col(mad) > 0, F.round(0.6745 * (F.col(value) - F.col(middle)) / F.col(mad), 2)).otherwise(F.lit(0.0))

    return (
        x.join(spread, by)
        .withColumn("views_score", score("log_views", "mid_views", "mad_views"))
        .withColumn("like_rate_score", score("like_rate", "mid_rate", "mad_rate"))
        .withColumn(
            "reason",
            F.when(
                (F.col("views_score") > THRESHOLD) & (F.col("like_rate_score") < 0), "views far above normal, likes did not follow"
            )
            .when(F.col("views_score") > THRESHOLD, "views far above normal")
            .when(F.col("views_score") < -THRESHOLD, "views far below normal")
            .when(F.abs("like_rate_score") > THRESHOLD, "like rate far from normal"),
        )
    )


def creator_segments(posts: DataFrame, k: int, seed: int) -> DataFrame | None:
    """Creators grouped into at most `k` segments, or None with too few creators that have MIN_POSTS posts."""
    features = ["log_reach", "engagement_pct", "variability", "posts_per_week"]
    creators = (
        posts.groupBy("handle", "platform", "simulated")
        .agg(
            F.count("*").alias("posts"),
            F.median("views").alias("typical_views"),
            F.round(100 * F.sum("likes") / F.sum("views"), 3).alias("engagement_pct"),
            F.round(F.stddev("views") / F.avg("views"), 3).alias("variability"),
            F.round(F.count("*") / F.greatest(F.datediff(F.max("posted_at"), F.min("posted_at")) / 7, F.lit(1.0)), 2).alias("posts_per_week"),
        )
        .where(F.col("posts") >= MIN_POSTS)
        .withColumn("log_reach", F.log1p("typical_views"))
        .na.drop(subset=["engagement_pct", "variability"])
        .cache()
    )
    k = min(k, creators.count() // 2)
    if k < 2:
        return None  # too few creators to compare
    assembled = VectorAssembler(inputCols=features, outputCol="raw").transform(creators)
    scaled = StandardScaler(inputCol="raw", outputCol="features", withMean=True).fit(assembled).transform(assembled)
    model = KMeans(k=k, seed=seed).fit(scaled)
    return model.transform(scaled).withColumnRenamed("prediction", "segment").drop("raw", "features", "log_reach")


def save(df: DataFrame, table: str) -> int:
    """Writes one Parquet file and swaps it in whole, so the app never reads half a table. Returns the number of rows.

    The results are aggregates, so they fit on the driver. Going through Arrow also avoids the winutils.exe that Spark's
    own file writer needs on Windows.
    """
    import pyarrow.parquet as pq

    data = df.limit(MAX_OUTPUT_ROWS).toArrow()
    target, fresh = LAKE / "shared" / table, LAKE / "shared" / f".{table}.new"
    shutil.rmtree(fresh, ignore_errors=True)
    fresh.mkdir(parents=True)
    pq.write_table(data, fresh / "part-0.parquet", compression="zstd")
    # One file replaced in place: at every moment the app sees either the old table or the new one, never none.
    target.mkdir(parents=True, exist_ok=True)
    os.replace(fresh / "part-0.parquet", target / "part-0.parquet")
    for stale in target.glob("*.parquet"):
        if stale.name != "part-0.parquet":
            stale.unlink()
    shutil.rmtree(fresh, ignore_errors=True)
    print(f"  {table}: {data.num_rows:,} rows")
    return data.num_rows


def main() -> None:
    """Reads the lake (or generates posts), then writes the three tables."""
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("--synthetic", type=int, metavar="N", help="generate N posts instead of reading the lake")
    args.add_argument("--segments", type=int, default=4)
    args.add_argument("--seed", type=int, default=7)
    args.add_argument("--master", default=os.environ.get("SPARK_MASTER", "local[*]"))
    opts = args.parse_args()
    if opts.synthetic is not None and opts.synthetic < 1:
        args.error("--synthetic needs a number above 0")

    source = LAKE / "raw" / "posts.parquet"
    if not opts.synthetic and not source.exists():
        sys.exit("No exported posts yet. Run `npm run lake:export` in frontend/ first, or try --synthetic 1000000.")

    # Without this Spark starts workers with whatever `python` is on PATH, which on Windows may be the Store stub.
    os.environ.setdefault("PYSPARK_PYTHON", sys.executable)
    spark = (
        SparkSession.builder.appName("trust-engagement")
        .master(opts.master)
        .config("spark.sql.session.timeZone", "UTC")
        .config("spark.sql.shuffle.partitions", "16")
        .config("spark.ui.enabled", "false")
        .config("spark.ui.showConsoleProgress", "false")
        .config("spark.driver.memory", os.environ.get("SPARK_DRIVER_MEMORY", "2g"))
        .getOrCreate()
    )
    spark.sparkContext.setLogLevel("ERROR")
    started = time.time()
    try:
        prefix = "synthetic_" if opts.synthetic else ""
        posts = synthetic_posts(spark, opts.synthetic, opts.seed) if opts.synthetic else spark.read.parquet(str(source))
        posts = posts.where("posted_at is not null and views > 0").withColumn("likes", F.coalesce("likes", F.lit(0))).cache()
        print(f"Analysing {posts.count():,} posts")

        save(creator_daily(posts), f"{prefix}creator_daily")
        scores = post_scores(posts).cache()
        save(
            scores.where("reason is not null")
            .select("handle", "platform", "post_id", "posted_at", "views", "likes", "views_score", "like_rate_score", "reason", "simulated")
            .orderBy(F.abs("views_score").desc()),
            f"{prefix}post_anomalies",
        )
        segments = creator_segments(posts, opts.segments, opts.seed)
        if segments is None:
            print("  creator_segments: skipped, too few creators")
        else:
            save(segments, f"{prefix}creator_segments")

        if opts.synthetic:
            suspicious = F.col("reason").isNotNull() & (F.col("views_score") > 0)
            # Sums over no rows are None, which happens when N is too small for any creator to have enough posts.
            hit, flagged, planted = (n or 0 for n in scores.agg(
                F.sum((suspicious & F.col("planted")).cast("int")), F.sum(suspicious.cast("int")), F.sum(F.col("planted").cast("int"))
            ).first())
            print(f"  planted fake-view posts found: {hit:,} of {planted:,} ({hit / max(planted, 1):.0%} recall, {hit / max(flagged, 1):.0%} precision)")
        print(f"Done in {time.time() - started:.0f}s")
    finally:
        spark.stop()


if __name__ == "__main__":
    main()
