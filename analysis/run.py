"""Run one analysis: python analysis/run.py retention [--as-of YYYY-MM-DD]"""

import argparse
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from pipeline.common import log_step, shutdown  # noqa: E402
from pipeline.etl import run_etl  # noqa: E402
from pipeline.retention import run_retention  # noqa: E402
from pipeline.revenue import run_revenue  # noqa: E402

# the two analyses the backend is allowed to run, mapped to the function that does the work
ANALYSES = {'retention': run_retention, 'revenue': run_revenue}


def main():
    # the backend calls this script with the analysis name as an argument,
    # e.g. "python analysis/run.py retention". argparse rejects any other name
    parser = argparse.ArgumentParser()
    parser.add_argument('analysis', choices=sorted(ANALYSES))
    parser.add_argument('--as-of', type=date.fromisoformat, default=date.today())
    args = parser.parse_args()

    try:
        log_step('start', analysis=args.analysis, as_of=args.as_of)
        # step 1: clean the data (same for both analyses)
        clean, report = run_etl(args.as_of)
        # step 2: run the mining part of the chosen analysis on the clean data
        ANALYSES[args.analysis](clean, report, args.as_of)
        log_step('done', analysis=args.analysis)
    except Exception as exc:  # report a clean error line for the UI
        log_step('error', message=f'{type(exc).__name__}: {exc}')
        return 1
    finally:
        # always close spark and the database connection, even if something failed
        shutdown()
    return 0


if __name__ == '__main__':
    sys.exit(main())
