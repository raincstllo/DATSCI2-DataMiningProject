import { Component, ElementRef, input, viewChild } from '@angular/core';

let nextId = 0;

/**
 * Accessible confirm dialog built on the native <dialog> element (focus is trapped and
 * Escape cancels). Usage: `if (await dialog.ask()) { ... }`.
 */
@Component({
  selector: 'app-confirm-dialog',
  template: `
    <dialog
      #dialog
      class="confirm"
      [attr.aria-labelledby]="uid + '-title'"
      [attr.aria-describedby]="uid + '-text'"
      (close)="onClose()"
    >
      <h2 [id]="uid + '-title'">{{ heading() }}</h2>
      <div [id]="uid + '-text'">
        <p>{{ message() }}</p>
        @if (items().length) {
          <ul class="confirm-items">
            @for (item of items(); track $index) {
              <li>{{ item }}</li>
            }
          </ul>
        }
      </div>
      <div class="actions">
        <button type="button" class="btn btn-secondary" (click)="finish(false)" autofocus>
          Cancel
        </button>
        <button type="button" class="btn" [class.btn-danger]="danger()" (click)="finish(true)">
          {{ confirmLabel() }}
        </button>
      </div>
    </dialog>
  `,
})
export class ConfirmDialog {
  readonly heading = input('Are you sure?');
  readonly message = input('');
  readonly confirmLabel = input('Delete');
  /** Optional list shown under the message, e.g. the lines a warning is about. */
  readonly items = input<string[]>([]);
  /** Red confirm button for destructive actions; set false for a plain "are you sure". */
  readonly danger = input(true);

  /** Keeps ids unique when a page has more than one dialog. */
  protected readonly uid = `confirm-${++nextId}`;

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private resolve: ((ok: boolean) => void) | null = null;
  private returnFocus: HTMLElement | null = null;

  ask(): Promise<boolean> {
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.dialog().nativeElement.showModal();
    return new Promise((resolve) => (this.resolve = resolve));
  }

  protected finish(ok: boolean): void {
    this.resolve?.(ok);
    this.resolve = null;
    this.dialog().nativeElement.close();
  }

  protected onClose(): void {
    // Escape key or programmatic close without a choice counts as Cancel.
    this.resolve?.(false);
    this.resolve = null;
    this.returnFocus?.focus();
  }
}
