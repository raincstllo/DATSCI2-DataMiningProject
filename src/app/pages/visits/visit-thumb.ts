import { Component, computed, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AttachmentSummary } from '../../core/records.models';
import { RecordsService } from '../../core/records.service';

/**
 * Small cover image for a visit row, with a "+N" badge for the other attachments.
 * Links to the visit's page, where all attachments are shown.
 */
@Component({
  selector: 'app-visit-thumb',
  imports: [RouterLink],
  template: `
    <a class="thumb" [routerLink]="['/visits', visitId()]" [attr.aria-label]="label()">
      @if (isPdf()) {
        <span class="pdf" aria-hidden="true">PDF</span>
      } @else if (url(); as src) {
        <img [src]="src" alt="" />
      }
      @if (summary().count > 1) {
        <span class="badge" aria-hidden="true">+{{ summary().count - 1 }}</span>
      }
    </a>
  `,
  styles: `
    :host {
      display: inline-block;
      vertical-align: middle;
    }

    .thumb {
      position: relative;
      display: grid;
      place-items: center;
      width: 3rem;
      height: 3rem;
      border: 1px solid var(--border);
      background: var(--tint);
      overflow: hidden;
    }

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    .pdf {
      font-size: 0.75rem;
      font-weight: 700;
      letter-spacing: 0.05em;
      color: var(--ink);
    }

    .badge {
      position: absolute;
      right: 0;
      bottom: 0;
      min-width: 1.25rem;
      padding: 0 0.25rem;
      background: var(--ink);
      color: var(--ink-text);
      font-size: 0.75rem;
      font-weight: 700;
      line-height: 1.25rem;
      text-align: center;
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class VisitThumb implements OnInit {
  readonly visitId = input.required<string>();
  readonly summary = input.required<AttachmentSummary>();

  private readonly records = inject(RecordsService);
  protected readonly url = signal<string | null>(null);

  protected readonly isPdf = computed(
    () => this.summary().cover.content_type === 'application/pdf',
  );
  protected readonly label = computed(() => {
    const n = this.summary().count;
    const name = `${n} attachment${n === 1 ? '' : 's'}, open visit ${this.visitId()}`;
    // Starts with the visible badge text so speech users can say what they see (WCAG 2.5.3).
    return n > 1 ? `+${n - 1} more, ${name}` : name;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      const u = this.url();
      if (u) URL.revokeObjectURL(u);
    });
  }

  ngOnInit(): void {
    if (this.isPdf()) return;
    const { id, has_thumb } = this.summary().cover;
    // Older uploads have no thumbnail, so fall back to the full file.
    const request = has_thumb
      ? this.records.attachmentThumb(this.visitId(), id)
      : this.records.attachmentFile(this.visitId(), id);
    request.subscribe({
      next: (blob) => this.url.set(URL.createObjectURL(blob)),
      error: () => {},
    });
  }
}
