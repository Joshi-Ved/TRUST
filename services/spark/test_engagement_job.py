"""python test_engagement_job.py: checks the anomaly rule and the outputs on a small dataset with a known answer."""

import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

os.environ.setdefault("PYSPARK_PYTHON", sys.executable)

import engagement_job as job
import pyarrow.parquet as pq
from pyspark.sql import SparkSession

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
spark.stop()
print("All Spark job tests passed")
