// Shared rules for patient and visit records (used by the API and the CSV import).

const SERVICES = [
  'Cleaning',
  'Consultation',
  'Crown',
  'Denture',
  'Denture Adjustment',
  'Extraction',
  'Fluoride',
  'Impaction',
  'Oral Prophylaxis',
  'Orthodontic Adjustment',
  'Orthodontic Treatment',
  'Restoration',
  'Root Canal Treatment',
  'Sealant',
  'X-ray',
];

// FDI two-digit numbering: quadrant then tooth. Permanent 11-48, primary 51-85.
const TOOTH = /^([1-4][1-8]|[5-8][1-5])$/;
const PATIENT_ID = /^P\d+$/;
const VISIT_ID = /^V\d+$/;
// Philippine mobile number, 11 digits.
const CONTACT = /^09\d{9}$/;

const MAX_FEE = 1_000_000;
const MAX_SERVICES_PER_VISIT = 20;

module.exports = {
  SERVICES,
  TOOTH,
  PATIENT_ID,
  VISIT_ID,
  CONTACT,
  MAX_FEE,
  MAX_SERVICES_PER_VISIT,
};
