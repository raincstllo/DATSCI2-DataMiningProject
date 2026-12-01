"""Shared helpers: config, one SparkSession, MongoDB access, step logging."""

import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
from pymongo import MongoClient

ROOT = Path(__file__).resolve().parents[2]
# python and the backend share the same .env file, so the database link is only written once
load_dotenv(ROOT / 'backend' / '.env')

# how many saved runs to keep per analysis type in the results collection
KEEP_RESULTS = 3

# kept as globals so we only make one spark session and one db connection per run
_spark = None
_client = None


def log_step(step, **detail):
    """Print one JSON line per pipeline step so the UI can show progress.

    Never pass personal data (names) here.
    """
    print(json.dumps({'step': step, **detail}, default=str), flush=True)


def get_spark():
    """Create the local SparkSession once and reuse it (Unit: SparkSession)."""
    global _spark
    if _spark is None:
        os.environ.setdefault('PYSPARK_PYTHON', sys.executable)
        os.environ.setdefault('PYSPARK_DRIVER_PYTHON', sys.executable)
        import pyspark
        from pyspark.sql import SparkSession

        # Spark's own lookup breaks on paths with spaces (Windows), so set it directly.
        os.environ.setdefault('SPARK_HOME', str(Path(pyspark.__file__).parent))

        # local[*] means spark runs on this computer and uses all CPU cores as workers.
        # shuffle partitions is lowered from the default 200 to 4 since our data is small
        _spark = (
            SparkSession.builder.master('local[*]')
            .appName('dental-clinic-analysis')
            .config('spark.sql.shuffle.partitions', '4')
            .config('spark.sql.session.timeZone', 'UTC')
            # arrow moves pandas data into spark (and back with toPandas) in one block.
            # without it, every spark action starts new python workers to re-read the rows,
            # which is very slow on windows
            .config('spark.sql.execution.arrow.pyspark.enabled', 'true')
            .config('spark.ui.enabled', 'false')
            .config('spark.ui.showConsoleProgress', 'false')
            .getOrCreate()
        )
        _spark.sparkContext.setLogLevel('ERROR')
    return _spark


def get_db():
    global _client
    uri = os.environ.get('MONGODB_URI')
    if not uri:
        raise RuntimeError('MONGODB_URI is not set in backend/.env')
    if _client is None:
        _client = MongoClient(uri)
    return _client.get_default_database(default='test')


def save_result(result_type, payload, metrics):
    """Store one analysis run in the `results` collection (the API contract)."""
    # every run is saved as a new document, so the dashboard just loads the latest one
    # instead of redoing the whole analysis each time the page opens
    doc = {
        'type': result_type,
        'generated_at': datetime.now(timezone.utc),
        'payload': payload,
        'metrics': metrics,
    }
    results = get_db().results
    inserted = results.insert_one(doc)
    # the analysis runs after every change, so only the newest few runs are kept.
    # old ones are deleted because they hold patient names and numbers (follow-up list)
    old = results.find({'type': result_type}, {'_id': 1}).sort('generated_at', -1).skip(KEEP_RESULTS)
    old_ids = [d['_id'] for d in old]
    if old_ids:
        results.delete_many({'_id': {'$in': old_ids}})
    return inserted.inserted_id


def shutdown():
    global _spark, _client
    if _spark is not None:
        _spark.stop()
        _spark = None
    if _client is not None:
        _client.close()
        _client = None
