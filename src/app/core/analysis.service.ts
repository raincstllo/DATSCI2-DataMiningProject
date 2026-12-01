import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { AnalysisStatus } from './api.models';

@Injectable({ providedIn: 'root' })
export class AnalysisService {
  private readonly http = inject(HttpClient);

  /** The latest automatic run and whether another one is waiting. */
  status(): Observable<AnalysisStatus> {
    return this.http.get<AnalysisStatus>('/api/analysis/status');
  }

  latest<T>(type: string): Observable<T> {
    return this.http.get<T>(`/api/results/${encodeURIComponent(type)}/latest`);
  }
}
