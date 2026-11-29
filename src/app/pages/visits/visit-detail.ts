import { Component, inject, OnInit, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FlashService } from '../../core/flash.service';
import { formatDate, formatPeso, formatPhone, todayIso } from '../../core/format';
import { Visit } from '../../core/records.models';
import { readApiError, RecordsService } from '../../core/records.service';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { ToothStrip } from '../../shared/tooth-strip';
import { VisitAttachments } from './visit-attachments';

/** One visit: patient, services, total and its attachments. */
@Component({
  selector: 'app-visit-detail',
  imports: [RouterLink, ConfirmDialog, ToothStrip, VisitAttachments],
  templateUrl: './visit-detail.html',
  styleUrl: './visit-detail.css',
})
export class VisitDetail implements OnInit {
  private readonly records = inject(RecordsService);
  private readonly router = inject(Router);
  private readonly flash = inject(FlashService);
  private readonly confirm = viewChild.required<ConfirmDialog>('deleteVisit');
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';

  protected readonly today = todayIso();
  protected readonly date = formatDate;
  protected readonly peso = formatPeso;
  protected readonly phone = formatPhone;

  protected readonly visit = signal<Visit | null>(null);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    this.records.getVisit(this.id).subscribe({
      next: (v) => this.visit.set(v),
      error: (err: unknown) =>
        this.error.set(readApiError(err, 'This visit could not be loaded.').message),
    });
  }

  protected async remove(): Promise<void> {
    const v = this.visit();
    if (!v || !(await this.confirm().ask())) return;
    this.records.deleteVisit(v.visit_id).subscribe({
      next: () => {
        this.flash.show(`Visit ${v.visit_id} deleted.`);
        this.router.navigate(['/patients', v.patient_id]);
      },
      error: (err: unknown) =>
        this.error.set(readApiError(err, 'The visit could not be deleted.').message),
    });
  }
}
