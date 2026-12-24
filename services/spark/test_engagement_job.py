"""python test_engagement_job.py: checks the anomaly rule and the outputs on a small dataset with a known answer."""

import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

os.environ.setdefault("PYSPARK_PYTHON", sys.executable)

import pyarrow.parquet as pq
from pyspark.sql import SparkSession

import engagement_job as job

spark = (
    SparkSession.builder.master("local[2]")
    .config("spark.sql.shuffle.partitions", "2")
    .config("spark.ui.enabled", "false")
    .config("spark.ui.showConsoleProgress", "false")
    .config("spark.sql.session.timeZone", "UTC")
    .getOrCreate()
)
spark.sparkContext.setLogLevel("ERROR")

start = datetime(2026, 1, 1, tzinfo=timezone.utc)
rows = [("@steady", "X / Twitter", f"s{i}", start + timedelta(days=i), 10_000 + 150 * (i % 7), 400 + 5 * (i % 5), False) for i in range(30)]
rows.append(("@steady", "X / Twitter", "bought", start + timedelta(days=30), 200_000, 410, False))
rows += [("@new", "YouTube", f"n{i}", start + timedelta(days=i), 10 ** (i + 2), 5, False) for i in range(3)]
posts = spark.createDataFrame(rows, "handle string, platform string, post_id string, posted_at timestamp, views long, likes long, simulated boolean").cache()

flagged = {r.post_id: r.reason for r in job.post_scores(posts).where("reason is not null").collect()}
assert flagged == {"bought": "views far above normal, likes did not follow"}, flagged

daily = {(r.handle, r.day.isoformat()): r for r in job.creator_daily(posts).collect()}
assert len(daily) == 34
assert daily[("@new", "2026-01-03")].avg_views_per_post_7d == 3700.0

assert job.creator_segments(posts, 4, 7) is None, "one creator with enough posts cannot be segmented"
many = job.synthetic_posts(spark, 6_000, 7).cache()
assert job.creator_segments(many, 3, 7).select("segment").distinct().count() == 3

job.LAKE = Path(tempfile.mkdtemp())
assert job.save(posts, "check") == 34 and job.save(posts.limit(2), "check") == 2
assert pq.read_table(job.LAKE / "shared" / "check").num_rows == 2, "a second run replaces the first"

assert pq.ParquetFile(job.LAKE / "shared" / "check" / "part-0.parquet").metadata.num_rows == 2
(job.LAKE / "shared" / "check" / "part-9.parquet").write_bytes(b"left over")
job.save(posts.limit(1), "check")
assert [f.name for f in (job.LAKE / "shared" / "check").iterdir()] == ["part-0.parquet"], "files of an older run are removed"
assert not (job.LAKE / "shared" / ".check.new").exists(), "no temporary folder is left for the app to find"



def made(n: int, handle: str, post_id: str, views: int, likes: int):
    """n equal posts, a day apart. Built by Spark itself, because starting Python workers is slow on Windows."""
    return spark.range(n).selectExpr(
        f"'{handle}' as handle", "'X / Twitter' as platform", f"{post_id} as post_id", "timestamp_seconds(1767225600 + id * 86400) as posted_at",
        f"{views}L as views", f"{likes}L as likes", "false as simulated",
    )


# A creator whose numbers never vary has no spread to measure against, and must not be flagged or divide by zero.
scores = job.post_scores(made(8, "@flat", "cast(id as string)", 1_000, 50)).collect()
assert len(scores) == 8 and all(r.reason is None and r.views_score == 0 for r in scores), "eight equal posts are all normal"
assert job.post_scores(made(7, "@flat", "cast(id as string)", 1_000, 50)).count() == 0, "seven posts are too few to say what is normal"

drop = posts.where("post_id like 's%'").union(made(1, "@steady", "'sunk'", 5, 0)).cache()
assert {r.post_id: r.reason for r in job.post_scores(drop).where("reason is not null").collect()} == {"sunk": "views far below normal"}

same = job.synthetic_posts(spark, 500, 7)
assert same.exceptAll(job.synthetic_posts(spark, 500, 7)).count() == 0, "the same seed gives the same posts"
spark.stop()
print("All Spark job tests passed")
