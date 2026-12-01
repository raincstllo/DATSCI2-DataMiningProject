import { Component, computed, inject, OnInit, output, signal, viewChild } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { formatDate, formatNumber } from '../../core/format';
import { ExpiredList } from '../../core/records.models';
import { readApiError, RecordsService } from '../../core/records.service';
import { ConfirmDialog } from '../../shared/confirm-dialog';

const plural = (n: number, one: string, many: string): string =>
  `${formatNumber(n)} ${n === 1 ? one : many}`;

/**
 * Patients whose last visit is more than 10 years ago. The owner picks which to delete and
 * confirms; the server checks the rule again before deleting anything.
 */
@Component({
  selector: 'app-deletion-due',
  imports: [ConfirmDialog],
  templateUrl: './deletion-due.html',
  styleUrls: ['./patients.css', './deletion-due.css'],
})
export class DeletionDue implements OnInit {
  private readonly records = inject(RecordsService);
  private readonly route = inject(ActivatedRoute);
  private readonly dialog = viewChild<ConfirmDialog>('deleteDialog');

  /** Tells the patient list to reload after records were deleted. */
  readonly deleted = output<void>();

  protected readonly date = formatDate;
  protected readonly data = signal<ExpiredList | null>(null);
  protected readonly selected = signal<ReadonlySet<string>>(new Set());
  protected readonly busy = signal(false);
  protected readonly message = signal('');
  protected readonly error = signal<string | null>(null);

  protected readonly items = computed(() => this.data()?.items ?? []);
  protected readonly allSelected = computed(
    () => this.items().length > 0 && this.items().every((p) => this.selected().has(p.patient_id)),
  );
  protected readonly someSelected = computed(() => this.selected().size > 0 && !this.allSelected());
  /** Totals for the patients ticked, shown on the button and in the confirm dialog. */
  protected readonly totals = computed(() => {
    const picked = this.items().filter((p) => this.selected().has(p.patient_id));
    return {
      patients: picked.length,
      whole: picked.filter((p) => p.whole_record).length,
      visits: picked.reduce((n, p) => n + p.old_visits, 0),
      attachments: picked.reduce((n, p) => n + p.attachments, 0),
    };
  });
  protected readonly confirmText = computed(() => {
    const t = this.totals();
    const kept = t.patients - t.whole;
    const records = t.whole
      ? ` ${plural(t.whole, 'patient record is', 'patient records are')} removed entirely.`
      : '';
    const stays = kept
      ? ` ${plural(kept, 'patient keeps', 'patients keep')} their newer visits.`
      : '';
    return (
      `${plural(t.visits, 'visit', 'visits')} and ${plural(t.attachments, 'attachment', 'attachments')} ` +
      `will be deleted permanently.${records}${stays} This cannot be undone.`
    );
  });

  protected plural = plural;

  ngOnInit(): void {
    this.load(true);
  }

  private load(focusIfLinked = false): void {
    this.records.listExpired().subscribe({
      next: (d) => {
        this.data.set(d);
        // keep only ticks for patients still on the list
        const ids = new Set(d.items.map((p) => p.patient_id));
        this.selected.update((set) => new Set([...set].filter((id) => ids.has(id))));
        // the home page notice links here with #due-deletion
        if (focusIfLinked && d.items.length && this.route.snapshot.fragment === 'due-deletion') {
          setTimeout(() => {
            const heading = document.getElementById('due-deletion');
            heading?.focus();
            heading?.scrollIntoView({ block: 'start' });
          });
        }
      },
      error: (err: unknown) =>
        this.error.set(
          readApiError(err, 'The records due for deletion could not be loaded.').message,
        ),
    });
  }

  protected toggle(id: string, on: boolean): void {
    this.selected.update((set) => {
      const next = new Set(set);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  protected toggleAll(on: boolean): void {
    this.selected.set(on ? new Set(this.items().map((p) => p.patient_id)) : new Set());
  }

  protected async deleteSelected(): Promise<void> {
    const ids = [...this.selected()];
    if (!ids.length) return;
    this.error.set(null);
    if (!(await this.dialog()?.ask())) return;
    this.busy.set(true);
    this.records.deleteExpired(ids).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.selected.set(new Set());
        const skipped = r.skipped
          ? ` ${plural(r.skipped, 'patient had', 'patients had')} nothing past retention any more.`
          : '';
        const whole = r.patients
          ? ` ${plural(r.patients, 'whole patient record was', 'whole patient records were')} removed.`
          : '';
        this.message.set(
          `Deleted ${plural(r.visits, 'visit', 'visits')} and ${plural(r.attachments, 'attachment', 'attachments')}.` +
            `${whole}${skipped}`,
        );
        this.load();
        this.deleted.emit();
        setTimeout(() => document.getElementById('due-deletion-status')?.focus());
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.error.set(readApiError(err, 'The records could not be deleted.').message);
      },
    });
  }
}
