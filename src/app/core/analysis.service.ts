import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { AnalysisStatus, FollowUp } from './api.models';

@Injectable({ providedIn: 'root' })
export class AnalysisService {
  private readonly http = inject(HttpClient);

  /** The latest automatic run and whether another one is waiting. */
  status(): Observable<AnalysisStatus> {
    return this.http.get<AnalysisStatus>('/api/analysis/status');
  }

  /** Removes a patient from the follow-up list until their next denture or cleaning. */
  dismissFollowUp(f: FollowUp): Observable<void> {
    return this.http.post<void>('/api/follow-ups/dismissals', {
      patient_id: f.patient_id,
      kind: f.kind,
      service_date: f.service_date,
    });
  }

  latest<T>(type: string): Observable<T> {
    return this.http.get<T>(`/api/results/${encodeURIComponent(type)}/latest`);
  }
}
