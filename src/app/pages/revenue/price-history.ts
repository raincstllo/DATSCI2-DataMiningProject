import { Component, computed, inject, signal } from '@angular/core';
import { ChartConfiguration, ChartData } from 'chart.js';
import { BaseChartDirective } from 'ng2-charts';
import { ChartThemeService } from '../../core/chart-theme';
import { ServicePrice } from '../../core/api.models';
import { formatMonth, formatPeso, formatPesoCompact } from '../../core/format';
import { ResultsStore } from '../../core/results.store';

/** "+8.7%", "−0.4%" or "No change", so the direction is in the text, not only a colour. */
export function formatPriceChange(change: number | null): string {
  if (change === null) return 'Not enough months';
  const pct = Math.round(change * 1000) / 10;
  if (pct === 0) return 'No change';
  return `${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%`;
}

/**
 * How each service's price changed over time. Prices are described, not predicted: they
 * move with outside events (fuel costs, pandemics, wars) that the records can't foresee.
 */
@Component({
  selector: 'app-price-history',
  imports: [BaseChartDirective],
  templateUrl: './price-history.html',
  styleUrl: './revenue.css',
})
export class PriceHistory {
  private readonly store = inject(ResultsStore);
  private readonly themes = inject(ChartThemeService);

  protected readonly fmt = { peso: formatPeso, month: formatMonth, change: formatPriceChange };
  protected readonly prices = computed(() => this.store.revenue().data?.payload.prices ?? null);

  /** The service shown in the chart; defaults to the one whose price moved the most. */
  private readonly picked = signal<string | null>(null);
  protected readonly selected = computed(() => {
    const services = this.prices()?.services ?? [];
    const picked = services.find((s) => s.service === this.picked());
    if (picked) return picked;
    return (
      [...services].sort((a, b) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0))[0] ?? null
    );
  });
  protected readonly rows = computed(() => {
    const name = this.selected()?.service;
    return (this.prices()?.monthly ?? []).filter((m) => m.service === name);
  });

  protected pick(service: string): void {
    this.picked.set(service);
  }

  protected periodText(s: ServicePrice, which: 'first_period' | 'last_period'): string {
    const p = s[which];
    return p ? `${formatMonth(p.from)} to ${formatMonth(p.to)}` : '';
  }

  protected readonly chartData = computed<ChartData<'line', number[]>>(() => {
    const t = this.themes.theme();
    const rows = this.rows();
    return {
      labels: rows.map((r) => formatMonth(r.month)),
      datasets: [
        {
          label: 'Average price',
          data: rows.map((r) => r.avg),
          borderColor: t.accent,
          backgroundColor: t.accent,
          pointStyle: 'circle',
          pointRadius: 4,
          pointHoverRadius: 6,
          borderWidth: 2,
        },
        // Shaded band between the lowest and highest price charged that month.
        {
          label: 'Highest',
          data: rows.map((r) => r.high),
          borderColor: 'transparent',
          backgroundColor: `${t.accent}2e`,
          pointRadius: 0,
          pointHitRadius: 0,
          fill: '+1',
        },
        {
          label: 'Lowest',
          data: rows.map((r) => r.low),
          borderColor: 'transparent',
          pointRadius: 0,
          pointHitRadius: 0,
          fill: false,
        },
      ],
    };
  });

  protected readonly chartOptions = computed<ChartConfiguration<'line'>['options']>(() => {
    const t = this.themes.theme();
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: t.reducedMotion ? false : { duration: 400 },
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          ticks: { color: t.muted, maxRotation: 0, autoSkip: true, autoSkipPadding: 12 },
          grid: { display: false },
          border: { color: t.axis },
        },
        y: {
          // start at 0 so small changes aren't blown up to look like big ones
          min: 0,
          ticks: { color: t.muted, callback: (v) => formatPesoCompact(Number(v)) },
          grid: { color: t.grid },
          border: { display: false },
        },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: (item) => item.dataset.label === 'Average price',
          callbacks: {
            label: (item) => {
              const r = this.rows()[item.dataIndex];
              return r
                ? `Average ${formatPeso(r.avg)} (lowest ${formatPeso(r.low)}, highest ${formatPeso(r.high)})`
                : '';
            },
          },
        },
      },
    };
  });

  protected readonly chartLabel = computed(() => {
    const s = this.selected();
    const rows = this.rows();
    if (!s || !rows.length) return '';
    return (
      `Line chart of the monthly average price of ${s.service}, with the lowest to highest price ` +
      `shaded: ` +
      rows.map((r) => `${formatMonth(r.month)} ${formatPeso(r.avg)}`).join(', ') +
      `. Change from the first to the last ${this.prices()?.period_months} months: ${formatPriceChange(s.change)}.`
    );
  });
}
