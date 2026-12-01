import { HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { AnalysisService } from './analysis.service';
import { AnalysisStatus } from './api.models';
import { ResultsStore } from './results.store';

const BUSY_POLL_MS = 1000;
const IDLE_POLL_MS = 5000;

/**
 * Follows the automatic analysis runs while the owner is signed in. The backend starts a run
 * a few seconds after records change; this asks for its status (every second while it runs)
 * and reloads the dashboards' results once a new run finishes.
 */
@Injectable({ providedIn: 'root' })
export class LiveAnalysis {
  private readonly api = inject(AnalysisService);
  private readonly store = inject(ResultsStore);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private active = false;
  /** Id of the last finished run whose results are loaded; undefined before the first check. */
  private loadedJobId: string | null | undefined;

  readonly status = signal<AnalysisStatus | null>(null);
  readonly unreachable = signal(false);

  start(): void {
    if (this.active) return;
    this.active = true;
    this.poll();
  }

  stop(): void {
    this.active = false;
    clearTimeout(this.timer);
    this.status.set(null);
    this.unreachable.set(false);
    this.loadedJobId = undefined;
  }

  private poll(): void {
    this.api.status().subscribe({
      next: (status) => {
        if (!this.active) return;
        this.unreachable.set(false);
        this.status.set(status);
        this.reloadIfNew(status);
        const busy = status.queued || status.job?.status === 'running';
        this.schedule(busy ? BUSY_POLL_MS : IDLE_POLL_MS);
      },
      error: (err: unknown) => {
        if (!this.active) return;
        // 401 means the session ended; the auth interceptor handles that
        if (err instanceof HttpErrorResponse && err.status === 401) return;
        this.unreachable.set(true);
        this.schedule(IDLE_POLL_MS);
      },
    });
  }

  private schedule(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.poll(), ms);
  }

  private reloadIfNew(status: AnalysisStatus): void {
    const job = status.job;
    const finished = job?.status === 'succeeded' ? job.id : null;
    if (this.loadedJobId === undefined) {
      // first check after signing in: the pages load the saved results themselves
      this.loadedJobId = finished;
      return;
    }
    if (finished && finished !== this.loadedJobId) {
      this.loadedJobId = finished;
      this.store.load('retention', true);
      this.store.load('revenue', true);
    }
  }
}
