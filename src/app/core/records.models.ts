export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Patient {
  patient_id: string;
  name: string;
  contact_number: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface PatientListItem extends Patient {
  visit_count: number;
  last_visit: string | null;
}

export interface ServiceLine {
  nature_of_visit: string;
  teeth_operated: string[];
  fee: number;
}

export interface Visit {
  visit_id: string;
  patient_id: string;
  patient_name?: string | null;
  /** Only on a single visit (GET /api/visits/:id). */
  patient_contact?: string | null;
  date_visited: string;
  services: ServiceLine[];
  total_fee: number;
  /** Only on the visit list: attachment count and cover, or null when there are none. */
  attachments?: AttachmentSummary | null;
}

export interface AttachmentSummary {
  count: number;
  cover: {
    id: string;
    content_type: Attachment['content_type'];
    caption: string;
    has_thumb: boolean;
  };
}

/** A photo or document attached to a visit. */
export interface Attachment {
  id: string;
  visit_id: string;
  filename: string;
  content_type: 'image/jpeg' | 'image/png' | 'application/pdf';
  size: number;
  caption: string;
  uploaded_at: string;
}

export interface PatientDetail extends Patient {
  visits: Visit[];
}

export interface PatientInput {
  name: string;
  contact_number: string | null;
}

export interface VisitInput {
  patient_id: string;
  date_visited: string;
  services: { nature_of_visit: string; teeth_operated: string; fee: number | null }[];
}

export interface VisitFilters {
  q?: string;
  service?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

/** Error body for 400 responses: one message per field path, e.g. "services.0.fee". */
export interface FieldErrors {
  error: string;
  fields?: Record<string, string>;
}

export interface VisitSummary {
  from: string;
  to: string;
  visits: number;
  patients: number;
  services: number;
  revenue: number;
}

/** A patient with visits past the retention period, for the owner to review. */
export interface ExpiredPatient {
  patient_id: string;
  name: string;
  contact_number: string | null;
  last_visit: string;
  /** Date of the newest visit that is past retention. */
  last_old_visit: string;
  /** Every visit is past retention, so the whole patient record is deleted. */
  whole_record: boolean;
  old_visits: number;
  /** Attachments on the old visits. */
  attachments: number;
}

export interface ExpiredList {
  retention_years: number;
  /** A visit before this date is past retention. */
  cutoff: string;
  items: ExpiredPatient[];
}

export interface DeleteExpiredResult {
  /** Whole patient records deleted (every visit was past retention). */
  patients: number;
  visits: number;
  attachments: number;
  /** Requested patients that no longer qualified and were left alone. */
  skipped: number;
}
