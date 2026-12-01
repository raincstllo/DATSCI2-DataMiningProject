import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable, shareReplay } from 'rxjs';
import {
  Attachment,
  DeleteExpiredResult,
  ExpiredList,
  FieldErrors,
  Page,
  Patient,
  PatientDetail,
  PatientInput,
  PatientListItem,
  Visit,
  VisitFilters,
  VisitInput,
  VisitSummary,
} from './records.models';

function params(values: object): HttpParams {
  let p = new HttpParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') p = p.set(key, String(value));
  }
  return p;
}

/** Turns an API error into a page message and per-field messages. */
export function readApiError(err: unknown, fallback: string): { message: string; fields: Record<string, string> } {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as Partial<FieldErrors> | null;
    if (err.status === 0 || err.status >= 500) {
      return { message: 'The server could not be reached. Check that the backend is running.', fields: {} };
    }
    return { message: body?.error ?? fallback, fields: body?.fields ?? {} };
  }
  return { message: fallback, fields: {} };
}

@Injectable({ providedIn: 'root' })
export class RecordsService {
  private readonly http = inject(HttpClient);

  /** The fixed list of services, loaded once. */
  readonly services$: Observable<string[]> = this.http
    .get<string[]>('/api/visits/services')
    .pipe(shareReplay(1));

  listPatients(q: string, page: number, pageSize = 25): Observable<Page<PatientListItem>> {
    return this.http.get<Page<PatientListItem>>('/api/patients', { params: params({ q, page, pageSize }) });
  }

  getPatient(id: string): Observable<PatientDetail> {
    return this.http.get<PatientDetail>(`/api/patients/${encodeURIComponent(id)}`);
  }

  createPatient(input: PatientInput): Observable<Patient> {
    return this.http.post<Patient>('/api/patients', input);
  }

  updatePatient(id: string, input: PatientInput): Observable<Patient> {
    return this.http.put<Patient>(`/api/patients/${encodeURIComponent(id)}`, input);
  }

  /** Patients past the 10-year retention period. */
  listExpired(): Observable<ExpiredList> {
    return this.http.get<ExpiredList>('/api/patients/expired');
  }

  /** Permanently deletes these patients with their visits and attachments (server re-checks). */
  deleteExpired(patientIds: string[]): Observable<DeleteExpiredResult> {
    return this.http.post<DeleteExpiredResult>('/api/patients/expired/delete', { patient_ids: patientIds });
  }

  deletePatient(id: string): Observable<void> {
    return this.http.delete<void>(`/api/patients/${encodeURIComponent(id)}`);
  }

  listVisits(filters: VisitFilters): Observable<Page<Visit>> {
    return this.http.get<Page<Visit>>('/api/visits', { params: params(filters) });
  }

  /** Totals for a date range; defaults to this month so far. */
  visitSummary(from?: string, to?: string): Observable<VisitSummary> {
    return this.http.get<VisitSummary>('/api/visits/summary', { params: params({ from, to }) });
  }

  getVisit(id: string): Observable<Visit> {
    return this.http.get<Visit>(`/api/visits/${encodeURIComponent(id)}`);
  }

  createVisit(input: VisitInput): Observable<Visit> {
    return this.http.post<Visit>('/api/visits', input);
  }

  updateVisit(id: string, input: VisitInput): Observable<Visit> {
    return this.http.put<Visit>(`/api/visits/${encodeURIComponent(id)}`, input);
  }

  deleteVisit(id: string): Observable<void> {
    return this.http.delete<void>(`/api/visits/${encodeURIComponent(id)}`);
  }

  listAttachments(visitId: string): Observable<Attachment[]> {
    return this.http.get<Attachment[]>(this.attachmentsUrl(visitId));
  }

  uploadAttachment(
    visitId: string,
    file: File,
    caption: string,
    thumb: Blob | null,
  ): Observable<Attachment> {
    const body = new FormData();
    body.append('caption', caption);
    body.append('file', file);
    if (thumb) body.append('thumb', thumb, 'thumb.jpg');
    return this.http.post<Attachment>(this.attachmentsUrl(visitId), body);
  }

  /** The file itself; fetched as a blob so the login token is sent with it. */
  attachmentFile(visitId: string, id: string): Observable<Blob> {
    return this.http.get(`${this.attachmentsUrl(visitId)}/${encodeURIComponent(id)}`, {
      responseType: 'blob',
    });
  }

  /** The small JPEG made at upload time (404 for PDFs and older uploads). */
  attachmentThumb(visitId: string, id: string): Observable<Blob> {
    return this.http.get(`${this.attachmentsUrl(visitId)}/${encodeURIComponent(id)}/thumb`, {
      responseType: 'blob',
    });
  }

  updateAttachmentCaption(visitId: string, id: string, caption: string): Observable<Attachment> {
    return this.http.patch<Attachment>(`${this.attachmentsUrl(visitId)}/${encodeURIComponent(id)}`, {
      caption,
    });
  }

  deleteAttachment(visitId: string, id: string): Observable<void> {
    return this.http.delete<void>(`${this.attachmentsUrl(visitId)}/${encodeURIComponent(id)}`);
  }

  private attachmentsUrl(visitId: string): string {
    return `/api/visits/${encodeURIComponent(visitId)}/attachments`;
  }
}
