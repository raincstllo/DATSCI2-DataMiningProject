// Records are kept for 10 years after a patient's last visit. After that, the owner reviews
// them on the Patients page and deletes them. Nothing is deleted automatically.
const mongoose = require('mongoose');
const Patient = require('../models/patient');
const Visit = require('../models/visit');
const FollowUpDismissal = require('../models/follow-up-dismissal');
const attachments = require('./attachments');
const { todayInManila } = require('../validation');

const RETENTION_YEARS = 10;

/** The same calendar day 10 years ago. A last visit before this date is past retention. */
function cutoffDate() {
  const [y, m, d] = todayInManila().split('-').map(Number);
  return new Date(Date.UTC(y - RETENTION_YEARS, m - 1, d));
}

/**
 * Patients whose last visit is before the cutoff, oldest first, with their visit and
 * attachment counts. Pass `patientIds` to check only those patients.
 */
async function findExpired(patientIds) {
  const cutoff = cutoffDate();
  const only = patientIds ? [{ $match: { patient_id: { $in: patientIds } } }] : [];
  const groups = await Visit.aggregate([
    ...only,
    {
      $group: {
        _id: '$patient_id',
        last_visit: { $max: '$date_visited' },
        visit_ids: { $push: '$visit_id' },
      },
    },
    { $match: { last_visit: { $lt: cutoff } } },
    { $sort: { last_visit: 1, _id: 1 } },
  ]);
  if (!groups.length) return { cutoff, items: [] };

  const patients = await Patient.find(
    { patient_id: mongoose.trusted({ $in: groups.map((g) => g._id) }) },
    { _id: 0, patient_id: 1, name: 1, contact_number: 1 },
  ).lean();
  const byId = new Map(patients.map((p) => [p.patient_id, p]));
  const files = await attachments.summaryForVisits(groups.flatMap((g) => g.visit_ids));

  const items = groups.map((g) => ({
    patient_id: g._id,
    name: byId.get(g._id)?.name ?? g._id,
    contact_number: byId.get(g._id)?.contact_number ?? null,
    last_visit: g.last_visit.toISOString().slice(0, 10),
    visits: g.visit_ids.length,
    attachments: g.visit_ids.reduce((n, id) => n + (files.get(id)?.count ?? 0), 0),
    visit_ids: g.visit_ids,
  }));
  return { cutoff, items };
}

/**
 * Deletes the given patients if they are still past retention: their attachments, visits,
 * follow-up removals and the patient record. Patients that no longer qualify are skipped.
 */
async function deleteExpired(patientIds) {
  const { items } = await findExpired(patientIds);
  const totals = {
    patients: 0,
    visits: 0,
    attachments: 0,
    skipped: patientIds.length - items.length,
  };
  for (const p of items) {
    for (const visitId of p.visit_ids) await attachments.removeAllForVisit(visitId);
    const visits = await Visit.deleteMany({ patient_id: p.patient_id });
    await FollowUpDismissal.deleteMany({ patient_id: p.patient_id });
    await Patient.deleteOne({ patient_id: p.patient_id });
    totals.patients += 1;
    totals.visits += visits.deletedCount;
    totals.attachments += p.attachments;
  }
  // counts only, never names or IDs
  console.log(
    `Deleted ${totals.patients} patients, ${totals.visits} visits and ${totals.attachments} attachments past the ${RETENTION_YEARS}-year retention period`,
  );
  return totals;
}

module.exports = { RETENTION_YEARS, cutoffDate, findExpired, deleteExpired };
