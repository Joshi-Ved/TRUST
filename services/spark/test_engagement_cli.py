"""python test_engagement_cli.py: runs the whole job as from the command line, on generated and on exported posts."""

import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

os.environ.setdefault("PYSPARK_PYTHON", sys.executable)
os.environ.setdefault("SPARK_MASTER", "local[2]")

import pyarrow as pa
import pyarrow.parquet as pq

import engagement_job as job

start = datetime(2026, 1, 1, tzinfo=timezone.utc)


def run(*argv: str) -> Path:
    """The whole job, as from the command line, in an empty lake."""
    sys.argv = ["engagement_job.py", *argv]
    job.main()
    return job.LAKE / "shared"


job.LAKE = Path(tempfile.mkdtemp())
try:
    run()
    raise AssertionError("without exported posts the job must stop")
except SystemExit as e:
    assert "lake:export" in str(e.code)
for bad in ("0", "-5"):
    try:
        run("--synthetic", bad)
        raise AssertionError(f"--synthetic {bad} must be refused")
    except SystemExit as e:
        assert e.code == 2

shared = run("--synthetic", "20")  # too few posts for any creator: no flags, no segments, and no crash
assert (shared / "synthetic_creator_daily").exists() and not (shared / "synthetic_creator_segments").exists()
shared = run("--synthetic", "400", "--segments", "2")
assert pq.read_table(shared / "synthetic_creator_segments").num_rows > 0

raw = job.LAKE / "raw"
raw.mkdir()
columns = {"handle": ["@a"] * 9, "platform": ["X / Twitter"] * 9, "post_id": [str(i) for i in range(9)], "posted_at": [start + timedelta(days=i) for i in range(8)] + [None], "views": [100] * 9, "likes": [None] * 9, "simulated": [False] * 9}
pq.write_table(pa.table(columns, schema=pa.schema([("handle", pa.string()), ("platform", pa.string()), ("post_id", pa.string()), ("posted_at", pa.timestamp("us", tz="UTC")), ("views", pa.int64()), ("likes", pa.int64()), ("simulated", pa.bool_())])), raw / "posts.parquet")
daily = pq.read_table(run() / "creator_daily").to_pylist()
assert len(daily) == 8 and all(r["likes"] == 0 for r in daily), "posts without a date are left out, missing likes count as 0"
print("All Spark command line tests passed")
