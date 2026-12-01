"""Extract visits from MongoDB, clean them with Spark, return a cached DataFrame (Unit: ETL)."""

from datetime import date

import pandas as pd
from pyspark.sql import functions as F
from pyspark.sql import types as T

from .common import get_db, get_spark, log_step

# records are kept for 10 years after the last visit; older visits are left out of the
# analysis (the owner deletes them from the Patients page). must match the backend
RETENTION_YEARS = 10

# we give spark the column types ourselves instead of letting it guess,
# so dates stay real dates and fees stay numbers
SCHEMA = T.StructType(
    [
        T.StructField('visit_id', T.StringType(), False),
        # position of the service inside its visit (0, 1, 2...). it keeps repeated services
        # apart, e.g. two crowns at the same fee in one visit stay two rows
        T.StructField('line', T.IntegerType(), False),
        T.StructField('patient_id', T.StringType(), False),
        T.StructField('name', T.StringType(), False),
        T.StructField('contact_number', T.StringType(), True),  # optional
        T.StructField('date_visited', T.DateType(), False),
        T.StructField('nature_of_visit', T.StringType(), False),
        T.StructField('teeth_operated', T.ArrayType(T.StringType()), False),
        T.StructField('fee', T.DoubleType(), False),
    ]
)


def extract():
    """Read one row per service line: visits unwound and joined with their patient.

    `_id` is dropped in the projection, before Spark sees the data.
    """
    # mongodb aggregation:
    # - $unwind splits a visit with many services into one row per service,
    #   and includeArrayIndex records each service's position in the visit as 'line'
    # - $lookup is like a SQL join, it attaches the patient's info using patient_id
    # - $project picks only the columns we need and renames them
    pipeline = [
        {'$unwind': {'path': '$services', 'includeArrayIndex': 'line'}},
        {
            '$lookup': {
                'from': 'patients',
                'localField': 'patient_id',
                'foreignField': 'patient_id',
                'as': 'patient',
            }
        },
        {'$unwind': '$patient'},
        {
            '$project': {
                '_id': 0,
                'visit_id': 1,
                'line': 1,
                'patient_id': 1,
                'name': '$patient.name',
                'contact_number': '$patient.contact_number',
                'date_visited': 1,
                'nature_of_visit': '$services.nature_of_visit',
                'teeth_operated': '$services.teeth_operated',
                'fee': '$services.fee',
            }
        },
    ]
    rows = []
    for doc in get_db().visits.aggregate(pipeline):
        rows.append(
            (
                doc['visit_id'],
                int(doc['line']),
                doc['patient_id'],
                doc['name'],
                doc.get('contact_number'),
                doc['date_visited'].date(),
                doc['nature_of_visit'],
                list(doc.get('teeth_operated') or []),
                float(doc['fee']),
            )
        )
    return rows


def run_etl(as_of=None):
    """Return (clean_df, report). `as_of` is the cutoff date, default today."""
    as_of = as_of or date.today()
    spark = get_spark()
    report = {'as_of': as_of.isoformat()}

    # E (extract): pull the rows out of mongodb and turn them into a spark dataframe
    # rows go through a pandas DataFrame so spark can load them with arrow (see get_spark).
    # cache keeps the loaded rows in memory for the cleaning steps below (Unit: ETL)
    rows = pd.DataFrame(extract(), columns=SCHEMA.fieldNames())
    df = spark.createDataFrame(rows, SCHEMA).cache()
    report['rows_loaded'] = df.count()
    log_step('extract', rows=report['rows_loaded'])

    # T (transform): the cleaning steps below. each one logs how many rows it found or removed
    # so the owner can see it happening in the UI

    # Repeated services: the same service, teeth and fee more than once in one visit.
    # the owner confirms these when saving the visit (e.g. several crowns at the same fee),
    # so we keep every line and only count the extra copies for the report.
    # teeth are sorted first so "16, 26" and "26, 16" count as the same
    same_service = ['visit_id', 'nature_of_visit', 'teeth_key', 'fee']
    report['repeated_service_lines'] = (
        df.withColumn('teeth_key', F.array_sort('teeth_operated'))
        .groupBy(same_service)
        .count()
        .filter('count > 1')
        .agg(F.sum(F.col('count') - 1))
        .first()[0]
        or 0
    )
    log_step('repeated_services', kept=report['repeated_service_lines'])

    # Visits dated after the run date cannot have happened yet.
    past = df.filter(F.col('date_visited') <= F.lit(as_of))
    report['future_rows_dropped'] = report['rows_loaded'] - past.count()
    log_step('drop_future_dates', dropped=report['future_rows_dropped'], cutoff=as_of)

    # Visits older than the retention period: left out, so a few very old records don't
    # stretch the monthly revenue history with years of empty months
    oldest = F.add_months(F.lit(as_of), -12 * RETENTION_YEARS)
    current = past.filter(F.col('date_visited') >= oldest)
    report['expired_rows_dropped'] = past.count() - current.count()
    log_step('drop_expired', dropped=report['expired_rows_dropped'], years=RETENTION_YEARS)

    clean = current.withColumn('patient_key', F.col('patient_id'))

    # Likely duplicates: different patient IDs with the same normalized name and number.
    # A missing number is treated as blank, so two numberless patients match on name alone.
    # we only count and report these, we don't merge them automatically,
    # since two different people can have the same name
    # "normalized" = trimmed, lowercase and with extra spaces removed, so "Juan  Cruz" = "juan cruz"
    contact = F.coalesce(F.col('contact_number'), F.lit(''))
    person = clean.withColumn(
        'person', F.concat_ws('|', F.lower(F.regexp_replace(F.trim('name'), r'\s+', ' ')), contact)
    )
    report['likely_duplicate_patients'] = (
        person.groupBy('person')
        .agg(F.countDistinct('patient_id').alias('ids'))
        .filter('ids > 1')
        .count()
    )
    # One patient ID recorded with different names or numbers.
    report['inconsistent_patient_ids'] = (
        clean.groupBy('patient_id')
        .agg(F.countDistinct('name', contact).alias('n'))  # countDistinct skips nulls
        .filter('n > 1')
        .count()
    )

    # repartition groups each patient's rows into the same partition, which helps later
    # when we group by patient. cache keeps the clean data in memory so spark doesn't
    # redo all the cleaning every time we use it again
    clean = clean.repartition(4, 'patient_key').cache()  # Unit: distributed processing
    report['rows_clean'] = clean.count()
    report['visits_clean'] = clean.select('visit_id').distinct().count()
    report['patients_clean'] = clean.select('patient_key').distinct().count()
    log_step(
        'clean',
        rows=report['rows_clean'],
        visits=report['visits_clean'],
        patients=report['patients_clean'],
        likely_duplicate_patients=report['likely_duplicate_patients'],
        inconsistent_patient_ids=report['inconsistent_patient_ids'],
    )
    return clean, report


def explode_teeth(df):
    """One row per tooth for tooth-level analysis; N/A visits keep a null tooth."""
    return df.withColumn('tooth', F.explode_outer('teeth_operated')).drop('teeth_operated')
