import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AnalysisService } from '../../core/analysis.service';
import { FollowUp, FollowUpKind } from '../../core/api.models';
import { formatDate, formatNumber, formatPhone, todayIso } from '../../core/format';
import { readApiError } from '../../core/records.service';
import { ResultsStore } from '../../core/results.store';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { Pager } from '../../shared/pager';

const PAGE_SIZE = 25;

export const FOLLOW_UP_LABELS: Record<FollowUpKind, string> = {
  Denture: 'Denture check',
  Cleaning: 'Cleaning',
};

const keyOf = (f: FollowUp): string => `${f.patient_id}|${f.kind}|${f.service_date}`;

/**
 * Patients due for a denture or cleaning follow-up, using the clinic's own timeframes:
 * denture 1 month after the denture visit (until an adjustment), cleaning 6 months after the
 * last cleaning. The owner can remove a patient by hand.
 */
@Component({
  selector: 'app-follow-up-due',
  imports: [RouterLink, Pager, ConfirmDialog],
  templateUrl: './follow-up-due.html',
  styleUrl: './retention.css',
})
export class FollowUpDue {
  private readonly api = inject(AnalysisService);
  private readonly store = inject(ResultsStore);
  private readonly dialog = viewChild.required<ConfirmDialog>('removeDialog');

  protected readonly labels = FOLLOW_UP_LABELS;
  protected readonly pageSize = PAGE_SIZE;
  protected readonly fmt = { date: formatDate, number: formatNumber, phone: formatPhone };

  protected readonly kindFilter = signal<'all' | FollowUpKind>('all');
  protected readonly page = signal(1);
  /** Removed in this visit to the page; the server also filters them out on the next load. */
  private readonly removed = signal<ReadonlySet<string>>(new Set());
  protected readonly pending = signal<FollowUp | null>(null);
  protected readonly busy = signal(false);
  protected readonly message = signal('');
  protected readonly error = signal<string | null>(null);

  private readonly all = computed(() =>
    (this.store.retention().data?.payload.follow_ups ?? []).filter(
      (f) => !this.removed().has(keyOf(f)),
    ),
  );
  protected readonly counts = computed(() => {
    const list = this.all();
    const denture = list.filter((f) => f.kind === 'Denture').length;
    return { all: list.length, Denture: denture, Cleaning: list.length - denture };
  });
  protected readonly filtered = computed(() => {
    const kind = this.kindFilter();
    return this.all().filter((f) => kind === 'all' || f.kind === kind);
  });
  protected readonly pageRows = computed(() =>
    this.filtered().slice((this.page() - 1) * PAGE_SIZE, this.page() * PAGE_SIZE),
  );
  protected readonly rangeText = computed(() => {
    const total = this.filtered().length;
    if (!total) return 'No one is due right now';
    const from = (this.page() - 1) * PAGE_SIZE + 1;
    const to = Math.min(total, from + PAGE_SIZE - 1);
    return `Showing ${formatNumber(from)}–${formatNumber(to)} of ${formatNumber(total)} follow-ups`;
  });
  protected readonly dialogMessage = computed(() => {
    const f = this.pending();
    if (!f) return '';
    const next = f.kind === 'Denture' ? 'denture' : 'cleaning';
    return (
      `${f.name} will be taken off the ${this.labels[f.kind].toLowerCase()} list. ` +
      `They are listed again only after a new ${next} is recorded and becomes due.`
    );
  });

  protected key = keyOf;

  /**
   * Counted from today's date each time the page shows it, not from when the analysis ran,
   * so the number stays current even if no records changed for a few days.
   */
  protected overdueText(f: FollowUp): string {
    const days = Math.max(0, Math.round((Date.parse(todayIso()) - Date.parse(f.due_date)) / 86_400_000));
    if (days === 0) return 'Due today';
    return `${formatNumber(days)} ${days === 1 ? 'day' : 'days'} overdue`;
  }

  protected setKind(value: string): void {
    this.kindFilter.set(value === 'Denture' || value === 'Cleaning' ? value : 'all');
    this.page.set(1);
  }

  protected async remove(f: FollowUp): Promise<void> {
    this.error.set(null);
    this.pending.set(f);
    if (!(await this.dialog().ask())) return;
    this.busy.set(true);
    this.api.dismissFollowUp(f).subscribe({
      next: () => {
        this.busy.set(false);
        this.removed.update((set) => new Set(set).add(keyOf(f)));
        // stay on a page that still has rows
        const pages = Math.max(1, Math.ceil(this.filtered().length / PAGE_SIZE));
        if (this.page() > pages) this.page.set(pages);
        this.message.set(`Removed ${f.name} from the ${this.labels[f.kind].toLowerCase()} list.`);
        setTimeout(() => document.getElementById('due-heading')?.focus());
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.error.set(readApiError(err, `${f.name} could not be removed from the list.`).message);
      },
    });
  }
}
