"""Area 1: patient retention segments with K-Means on recency, frequency and spend,
plus the clinic's follow-up list for denture and cleaning patients."""

import numpy as np
from pyspark.sql import functions as F
from sklearn.cluster import KMeans
from sklearn.metrics import silhouette_score
from sklearn.preprocessing import StandardScaler

from .common import log_step, save_result

K = 3  # frequent, infrequent, inactive
K_SCAN = range(2, 7)  # we also try k = 2 to 6 just to compare silhouette scores
SEED = 42  # fixed seed so k-means gives the same result every run
# this is RFM (recency, frequency, monetary), a common way to group customers:
# - recency_days: how many days since their last visit
# - frequency: how many visits they had
# - log_monetary: how much they spent in total. we use log because a few patients spend
#   way more than everyone else, and log shrinks those big numbers so they don't take over
FEATURES = ['recency_days', 'frequency', 'log_monetary']

STRATEGIES = {
    'Frequent': 'Keep them engaged: thank-you messages, reminders for routine cleaning, '
    'priority scheduling.',
    'Infrequent': 'Nudge them back: recall reminders at 6 months, highlight preventive '
    'services such as cleaning and fluoride.',
    'Inactive': 'No active outreach: the clinic stops follow-ups a year after the last '
    'visit, and why a patient stops coming is their own choice. Welcome them back if they book.',
}

# follow-up rules from the clinic (not data mining, just their own timeframes):
# - denture: reach out 1 month after the denture visit, until a denture adjustment is done.
#   stop after 1 year from the denture visit
# - cleaning: reach out 6 months after the last cleaning. stop once their last visit of
#   any kind is more than 1 year ago
DENTURE = 'Denture'
DENTURE_ADJUSTMENT = 'Denture Adjustment'
CLEANINGS = ['Cleaning', 'Oral Prophylaxis']  # both count as a cleaning
DENTURE_DUE_MONTHS = 1
CLEANING_DUE_MONTHS = 6
STOP_AFTER_MONTHS = 12


def build_features(clean, as_of):
    """One row per patient, built with Spark aggregations (Unit: Spark SQL / ETL).

    Name and contact number are carried only for the owner's follow-up list, never as features.
    """
    per_patient = clean.groupBy('patient_key').agg(
        F.first('name').alias('name'),
        F.first('contact_number').alias('contact_number'),
        F.max('date_visited').alias('last_visit'),
        F.min('date_visited').alias('first_visit'),
        F.countDistinct('visit_id').alias('frequency'),
        F.sum('fee').alias('monetary'),
    )
    per_patient = per_patient.withColumn(
        'recency_days', F.datediff(F.lit(as_of), F.col('last_visit'))
    ).withColumn('log_monetary', F.log1p('monetary'))
    return per_patient.toPandas()


def build_follow_ups(clean, as_of):
    """Patients due for a denture or cleaning follow-up, most overdue first (Unit: Spark SQL)."""

    def last_date_of(services):
        # latest date the patient had one of these services (null if never)
        return F.max(F.when(F.col('nature_of_visit').isin(services), F.col('date_visited')))

    per_patient = clean.groupBy('patient_key').agg(
        F.first('name').alias('name'),
        F.first('contact_number').alias('contact_number'),
        F.max('date_visited').alias('last_visit'),
        last_date_of([DENTURE]).alias('last_denture'),
        last_date_of([DENTURE_ADJUSTMENT]).alias('last_adjustment'),
        last_date_of(CLEANINGS).alias('last_cleaning'),
    )
    today = F.lit(as_of)

    # denture: due 1 month after the latest denture visit, no adjustment since then,
    # and less than a year since that denture visit
    denture_due = F.add_months('last_denture', DENTURE_DUE_MONTHS)
    denture = per_patient.filter(
        F.col('last_denture').isNotNull()
        & (today >= denture_due)
        & (F.col('last_adjustment').isNull() | (F.col('last_adjustment') <= F.col('last_denture')))
        & (today < F.add_months('last_denture', STOP_AFTER_MONTHS))
    ).select(
        'patient_key', 'name', 'contact_number', 'last_visit',
        F.lit('Denture').alias('kind'),
        F.col('last_denture').alias('service_date'),
        denture_due.alias('due_date'),
    )

    # cleaning: due 6 months after the latest cleaning, and their last visit of any kind
    # was less than a year ago
    cleaning_due = F.add_months('last_cleaning', CLEANING_DUE_MONTHS)
    cleaning = per_patient.filter(
        F.col('last_cleaning').isNotNull()
        & (today >= cleaning_due)
        & (today < F.add_months('last_visit', STOP_AFTER_MONTHS))
    ).select(
        'patient_key', 'name', 'contact_number', 'last_visit',
        F.lit('Cleaning').alias('kind'),
        F.col('last_cleaning').alias('service_date'),
        cleaning_due.alias('due_date'),
    )

    due = denture.unionByName(cleaning).withColumn('days_overdue', F.datediff(today, 'due_date'))
    return [
        {
            'patient_id': r.patient_key,
            'name': r.name,
            'contact_number': r.contact_number,
            'kind': r.kind,
            'service_date': r.service_date.isoformat(),
            'due_date': r.due_date.isoformat(),
            'days_overdue': int(r.days_overdue),
            'last_visit': r.last_visit.isoformat(),
        }
        for r in due.orderBy(F.desc('days_overdue'), 'patient_key').collect()
    ]


def label_clusters(df):
    """Name clusters from their centroids: most recent-gap is Inactive, then by frequency."""
    # k-means only gives clusters numbers (0, 1, 2), not names. so we look at the average
    # of each cluster: the one with the longest time since last visit is "inactive",
    # and of the other two, the one with more visits is "frequent"
    centroids = df.groupby('cluster')[['recency_days', 'frequency']].mean()
    inactive = centroids['recency_days'].idxmax()
    rest = centroids.drop(index=inactive).sort_values('frequency', ascending=False)
    names = {inactive: 'Inactive', rest.index[0]: 'Frequent'}
    for c in rest.index[1:]:
        names[c] = 'Infrequent'
    return df['cluster'].map(names)


def run_retention(clean, etl_report, as_of):
    pdf = build_features(clean, as_of)
    log_step('features', patients=len(pdf), features=FEATURES)

    # k-means works with distances, so all features need to be on the same scale.
    # without scaling, recency (hundreds of days) would matter way more than frequency
    # (a few visits). StandardScaler makes each feature have mean 0 and std 1
    x = StandardScaler().fit_transform(pdf[FEATURES].to_numpy(dtype=float))

    # silhouette score checks how well separated the clusters are (-1 to 1, higher is better).
    # we compute it for k = 2 to 6 so we can show how k = 3 compares to other choices
    scan = {}
    for k in K_SCAN:
        labels = KMeans(n_clusters=k, n_init=10, random_state=SEED).fit_predict(x)
        scan[k] = round(float(silhouette_score(x, labels)), 4)
    log_step('k_scan', silhouette_by_k=scan)

    # the final model uses k = 3 because the clinic wants 3 groups (frequent, infrequent, inactive).
    # n_init=10 means k-means is run 10 times with different starting points and keeps the best one
    model = KMeans(n_clusters=K, n_init=10, random_state=SEED).fit(x)
    pdf['cluster'] = model.labels_
    pdf['segment'] = label_clusters(pdf)
    silhouette = float(silhouette_score(x, model.labels_))
    log_step('kmeans', k=K, silhouette=round(silhouette, 4), inertia=round(model.inertia_, 2))

    # summary of each group for the dashboard, plus the follow-up strategy for that group
    segments = []
    for name in ['Frequent', 'Infrequent', 'Inactive']:
        part = pdf[pdf['segment'] == name]
        segments.append(
            {
                'segment': name,
                'patients': int(len(part)),
                'share': round(len(part) / len(pdf), 4),
                'avg_recency_days': round(float(part['recency_days'].mean()), 1),
                'avg_visits': round(float(part['frequency'].mean()), 2),
                'avg_total_fee': round(float(part['monetary'].mean()), 2),
                'total_revenue': round(float(part['monetary'].sum()), 2),
                'strategy': STRATEGIES[name],
            }
        )

    patients = [
        {
            'patient_id': r.patient_key,
            'name': r.name,
            'contact_number': r.contact_number,
            'segment': r.segment,
            'last_visit': r.last_visit.isoformat(),
            'visits': int(r.frequency),
            'total_fee': round(float(r.monetary), 2),
            'recency_days': int(r.recency_days),
        }
        for r in pdf.sort_values(['segment', 'recency_days']).itertuples()
    ]

    follow_ups = build_follow_ups(clean, as_of)
    denture_due = sum(1 for f in follow_ups if f['kind'] == 'Denture')
    log_step('follow_ups', denture=denture_due, cleaning=len(follow_ups) - denture_due)

    metrics = {
        'algorithm': 'K-Means (scikit-learn)',
        'k': K,
        'features': FEATURES,
        'scaling': 'StandardScaler',
        'silhouette': round(silhouette, 4),
        'silhouette_by_k': {str(k): v for k, v in scan.items()},
        'inertia': round(float(model.inertia_), 2),
        'etl': etl_report,
        'follow_up_rules': {
            'denture_due_months': DENTURE_DUE_MONTHS,
            'cleaning_due_months': CLEANING_DUE_MONTHS,
            'stop_after_months': STOP_AFTER_MONTHS,
            'denture_due': denture_due,
            'cleaning_due': len(follow_ups) - denture_due,
        },
    }
    payload = {
        'as_of': as_of.isoformat(),
        'segments': segments,
        'patients': patients,
        'follow_ups': follow_ups,
    }
    result_id = save_result('retention', payload, metrics)
    log_step('saved', type='retention', result_id=result_id)
    return payload, metrics
