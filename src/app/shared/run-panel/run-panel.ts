import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { JobStep } from '../../core/api.models';
import { formatDate, formatDateTime, formatMonth, formatNumber, formatPeso } from '../../core/format';
import { LiveAnalysis } from '../../core/live-analysis.service';

const num = (v: unknown): string => (typeof v === 'number' ? formatNumber(v) : String(v ?? ''));
const peso = (v: unknown): string => (typeof v === 'number' ? formatPeso(v) : String(v ?? ''));

/** Plain-language text for each pipeline step reported by analysis/run.py. */
const STEP_TEXT: Record<string, (s: JobStep) => string> = {
  start: () => 'Pipeline started',
  analysis: (s) =>
    s['name'] === 'retention'
      ? 'Patient retention: K-Means clustering'
      : 'Revenue: Random Forest forecast and Apriori rules',
  extract: (s) => `Loaded ${num(s['rows'])} visit rows from MongoDB`,
  repeated_services: (s) =>
    `Kept ${num(s['kept'])} repeated services (same service, teeth and fee in one visit)`,
  drop_future_dates: (s) =>
    `Removed ${num(s['dropped'])} rows dated after ${formatDate(String(s['cutoff']))}`,
  drop_expired: (s) =>
    `Left out ${num(s['dropped'])} rows older than the ${num(s['years'])}-year retention period`,
  clean: (s) =>
    `Clean data ready: ${num(s['rows'])} rows, ${num(s['visits'])} visits, ` +
    `${num(s['patients'])} patients`,
  // Retention
  features: (s) =>
    `Built features for ${num(s['patients'])} patients: days since last visit, ` +
    'number of visits, total spend',
  k_scan: () => 'Compared 2 to 6 segments by silhouette score',
  follow_ups: (s) =>
    `Listed ${num(s['denture'])} denture and ${num(s['cleaning'])} cleaning follow-ups that are due`,
  kmeans: (s) =>
    `Grouped patients into ${num(s['k'])} segments with K-Means ` +
    `(silhouette score ${Number(s['silhouette']).toFixed(3)})`,
  // Revenue
  monthly_series: (s) =>
    `Built monthly totals: ${num(s['months'])} complete months × ${num(s['services'])} ` +
    `services, up to ${formatMonth(String(s['last_month']))}`,
  forecast_features: (s) =>
    `Built ${num(s['rows'])} rows of forecast features: past months, 3-month average, ` +
    'time of year, service',
  random_forest: (s) =>
    `Trained a Random Forest on ${num(s['train_months'])} months and tested it on the last ` +
    `${num(s['test_months'])}: average monthly error ${peso(s['mae'])}`,
  forecast: (s) => {
    const months = Array.isArray(s['months']) ? (s['months'] as string[]) : [];
    return months.length
      ? `Forecast ${formatMonth(months[0])} to ${formatMonth(months[months.length - 1])}`
      : 'Forecast the next months';
  },
  price_history: (s) =>
    `Summarised the monthly price of ${num(s['services'])} services ` +
    `(${num(s['changed'])} changed between the first and last 3 months)`,
  apriori: (s) =>
    `Found ${num(s['rules'])} service combinations in ${num(s['baskets'])} patient histories ` +
    'with Apriori',
  saved: (s) => `Saved the ${String(s['type'] ?? '')} results to MongoDB`,
  done: () => 'Analysis complete',
  error: (s) => `Failed: ${String(s['message'] ?? 'unknown error')}`,
};

/**
 * Live status of the automatic analysis: whether results are up to date, and the pipeline
 * steps of the current (or last) run. Runs start on their own when records change.
 */
@Component({
  selector: 'app-run-panel',
  imports: [NgTemplateOutlet],
  templateUrl: './run-panel.html',
  styleUrl: './run-panel.css',
})
export class RunPanel {
  protected readonly live = inject(LiveAnalysis);

  readonly heading = input('Live analysis');
  readonly description = input('');
  /** Unique id prefix when several panels share a page. */
  readonly idPrefix = input('run');
  /** Use 3 when the panel sits inside a section that already has an h2. */
  readonly headingLevel = input<2 | 3>(2);

  protected readonly job = computed(() => this.live.status()?.job ?? null);
  protected readonly running = computed(() => this.job()?.status === 'running');
  protected readonly queued = computed(() => !this.running() && !!this.live.status()?.queued);
  protected readonly steps = computed(() =>
    (this.job()?.steps ?? []).map((s) => ({
      key: `${s.step}-${s.at}`,
      text: (STEP_TEXT[s.step] ?? (() => s.step))(s),
      error: s.step === 'error',
      section: s.step === 'analysis',
    })),
  );
  /** The pipeline reported "done" but the process is still shutting Spark down. */
  protected readonly finishing = computed(
    () => this.running() && this.job()?.steps.at(-1)?.step === 'done',
  );
  protected readonly state = computed(() => {
    const job = this.job();
    if (!this.live.status()) return 'Checking for updates…';
    if (this.finishing()) return 'Finishing up and loading the new results…';
    if (this.running()) return 'Updating with the latest records…';
    if (this.queued()) return 'Records changed. Updating in a few seconds…';
    if (!job) return 'Waiting for the first update.';
    if (job.status === 'failed') return 'The last update failed. It will try again when records change.';
    return `Up to date. Last updated ${formatDateTime(job.finishedAt ?? job.startedAt)}.`;
  });
}
