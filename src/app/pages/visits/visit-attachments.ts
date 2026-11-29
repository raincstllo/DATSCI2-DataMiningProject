import {
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { Attachment } from '../../core/records.models';
import { readApiError, RecordsService } from '../../core/records.service';
import { makeThumbnail } from '../../core/thumbnail';
import { ConfirmDialog } from '../../shared/confirm-dialog';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 20;
const MAX_CAPTION = 200;
const ALLOWED = ['image/jpeg', 'image/png', 'application/pdf'];

/** Photos and PDFs attached to a saved visit (X-rays, intraoral photos, letters). */
@Component({
  selector: 'app-visit-attachments',
  imports: [ConfirmDialog],
  templateUrl: './visit-attachments.html',
  styleUrl: './visit-attachments.css',
})
export class VisitAttachments implements OnInit {
  readonly visitId = input.required<string>();

  private readonly records = inject(RecordsService);
  private readonly confirm = viewChild(ConfirmDialog);
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
  private readonly viewer = viewChild<ElementRef<HTMLDialogElement>>('viewer');

  protected readonly maxCaption = MAX_CAPTION;
  protected readonly maxFiles = MAX_FILES;

  protected readonly items = signal<Attachment[]>([]);
  /** Object URLs for loaded files, by attachment id. */
  protected readonly urls = signal<Record<string, string>>({});
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly status = signal('');

  protected readonly caption = signal('');
  protected readonly uploading = signal(false);
  protected readonly errors = signal<Record<string, string>>({});

  protected readonly editing = signal<string | null>(null);
  protected readonly editText = signal('');
  protected readonly editError = signal<string | null>(null);

  protected readonly viewing = signal<Attachment | null>(null);
  protected readonly deleteTarget = signal<Attachment | null>(null);

  constructor() {
    inject(DestroyRef).onDestroy(() =>
      Object.values(this.urls()).forEach((u) => URL.revokeObjectURL(u)),
    );
  }

  ngOnInit(): void {
    this.records.listAttachments(this.visitId()).subscribe({
      next: (list) => {
        this.items.set(list);
        this.loading.set(false);
        list.forEach((a) => this.loadFile(a));
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.loadError.set(readApiError(err, 'The attachments could not be loaded.').message);
      },
    });
  }

  protected isImage(a: Attachment): boolean {
    return a.content_type !== 'application/pdf';
  }

  protected label(a: Attachment, index: number): string {
    return a.caption || `${this.isImage(a) ? 'Image' : 'PDF'} ${index + 1}, ${a.filename}`;
  }

  protected size(bytes: number): string {
    return bytes >= 1024 * 1024
      ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
      : `${Math.ceil(bytes / 1024)} KB`;
  }

  protected uploadedOn(iso: string): string {
    return new Date(iso).toLocaleDateString('en-PH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }

  // ------------------------------------------------------------ upload

  protected async upload(event: Event): Promise<void> {
    event.preventDefault();
    const file = this.fileInput()?.nativeElement.files?.[0];
    const caption = this.caption().trim();
    const errors: Record<string, string> = {};
    if (!file) errors['file'] = 'Choose a file to attach.';
    else if (!ALLOWED.includes(file.type))
      errors['file'] = 'Only JPEG, PNG or PDF files can be attached.';
    else if (file.size > MAX_BYTES)
      errors['file'] = 'The file is larger than 10 MB. Choose a smaller one.';
    if (caption.length > MAX_CAPTION)
      errors['caption'] = `Keep the caption to ${MAX_CAPTION} characters.`;
    if (this.items().length >= MAX_FILES)
      errors['file'] = `A visit can have up to ${MAX_FILES} attachments. Delete one first.`;
    this.errors.set(errors);
    if (Object.keys(errors).length || !file) {
      setTimeout(() =>
        document.getElementById(errors['file'] ? 'attach-file' : 'attach-caption')?.focus(),
      );
      return;
    }

    this.uploading.set(true);
    this.status.set(`Uploading ${file.name}…`);
    const thumb = await makeThumbnail(file);
    this.records.uploadAttachment(this.visitId(), file, caption, thumb).subscribe({
      next: (a) => {
        this.uploading.set(false);
        this.items.update((list) => [...list, a]);
        this.loadFile(a);
        this.caption.set('');
        this.fileInput()!.nativeElement.value = '';
        this.status.set(`${a.filename} attached.`);
      },
      error: (err: unknown) => {
        this.uploading.set(false);
        const { message, fields } = readApiError(err, 'The file could not be attached.');
        this.errors.set(Object.keys(fields).length ? fields : { file: message });
        this.status.set('');
        setTimeout(() =>
          document.getElementById(fields['caption'] ? 'attach-caption' : 'attach-file')?.focus(),
        );
      },
    });
  }

  protected clearFileError(): void {
    if (this.errors()['file']) this.errors.update(({ file, ...rest }) => rest);
  }

  private loadFile(a: Attachment): void {
    this.records.attachmentFile(this.visitId(), a.id).subscribe({
      next: (blob) => this.urls.update((u) => ({ ...u, [a.id]: URL.createObjectURL(blob) })),
      error: () => {},
    });
  }

  // ------------------------------------------------------------ view

  protected open(a: Attachment): void {
    const url = this.urls()[a.id];
    if (!url) return;
    if (!this.isImage(a)) {
      window.open(url, '_blank', 'noopener');
      return;
    }
    this.viewing.set(a);
    this.viewer()?.nativeElement.showModal();
  }

  protected closeViewer(): void {
    this.viewer()?.nativeElement.close();
  }

  // ------------------------------------------------------------ caption

  protected startEdit(a: Attachment): void {
    this.editing.set(a.id);
    this.editText.set(a.caption);
    this.editError.set(null);
    setTimeout(() => document.getElementById(`caption-${a.id}`)?.focus());
  }

  protected cancelEdit(a: Attachment): void {
    this.editing.set(null);
    setTimeout(() => document.getElementById(`edit-${a.id}`)?.focus());
  }

  protected saveCaption(event: Event, a: Attachment): void {
    event.preventDefault();
    const text = this.editText().trim();
    if (text.length > MAX_CAPTION) {
      this.editError.set(`Keep the caption to ${MAX_CAPTION} characters.`);
      return;
    }
    this.records.updateAttachmentCaption(this.visitId(), a.id, text).subscribe({
      next: (updated) => {
        this.items.update((list) => list.map((x) => (x.id === a.id ? updated : x)));
        this.status.set('Caption saved.');
        this.cancelEdit(a);
      },
      error: (err: unknown) => {
        const { message, fields } = readApiError(err, 'The caption could not be saved.');
        this.editError.set(fields['caption'] ?? message);
      },
    });
  }

  // ------------------------------------------------------------ delete

  protected async remove(a: Attachment): Promise<void> {
    this.deleteTarget.set(a);
    if (!(await this.confirm()?.ask())) return;
    this.records.deleteAttachment(this.visitId(), a.id).subscribe({
      next: () => {
        const url = this.urls()[a.id];
        if (url) URL.revokeObjectURL(url);
        this.items.update((list) => list.filter((x) => x.id !== a.id));
        this.status.set(`${a.filename} deleted.`);
        setTimeout(() => document.getElementById('attach-file')?.focus());
      },
      error: (err: unknown) =>
        this.status.set(readApiError(err, 'The file could not be deleted.').message),
    });
  }
}
