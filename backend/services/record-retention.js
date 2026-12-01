// Visit records are kept for 10 years. After that, the owner reviews them on the Patients
// page and deletes them; a patient whose every visit is that old is deleted as a whole.
// Nothing is deleted automatically.
const mongoose = require('mongoose');
const Patient = require('../models/patient');
const Visit = require('../models/visit');
const FollowUpDismissal = require('../models/follow-up-dismissal');
const attachments = require('./attachments');
const { todayInManila } = require('../validation');

const RETENTION_YEARS = 10;

/** The same calendar day 10 years ago. A visit before this date is past retention. */
function cutoffDate() {
  const [y, m, d] = todayInManila().split('-').map(Number);
  return new Date(Date.UTC(y - RETENTION_YEARS, m - 1, d));
}

/**
 * Patients with at least one visit older than the cutoff, oldest first. For each: the old
 * visits (with their attachment count), and whether that is their whole record (every visit
 * is old) or they still have newer visits. Pass `patientIds` to check only those patients.
 */
async function findExpired(patientIds) {
  const cutoff = cutoffDate();
  const only = patientIds ? [{ $match: { patient_id: { $in: patientIds } } }] : [];
  const isOld = { $lt: ['$date_visited', cutoff] };
  const groups = await Visit.aggregate([
    ...only,
    {
      $group: {
        _id: '$patient_id',
        last_visit: { $max: '$date_visited' },
        total_visits: { $sum: 1 },
        old_visit_ids: { $push: { $cond: [isOld, '$visit_id', '$$REMOVE'] } },
        last_old_visit: { $max: { $cond: [isOld, '$date_visited', null] } },
      },
    },
    { $match: { 'old_visit_ids.0': { $exists: true } } },
    { $sort: { last_old_visit: 1, _id: 1 } },
  ]);
  if (!groups.length) return { cutoff, items: [] };

  const patients = await Patient.find(
    { patient_id: mongoose.trusted({ $in: groups.map((g) => g._id) }) },
    { _id: 0, patient_id: 1, name: 1, contact_number: 1 },
  ).lean();
  const byId = new Map(patients.map((p) => [p.patient_id, p]));
  const files = await attachments.summaryForVisits(groups.flatMap((g) => g.old_visit_ids));

  const items = groups.map((g) => ({
    patient_id: g._id,
    name: byId.get(g._id)?.name ?? g._id,
    contact_number: byId.get(g._id)?.contact_number ?? null,
    last_visit: g.last_visit.toISOString().slice(0, 10),
    last_old_visit: g.last_old_visit.toISOString().slice(0, 10),
    // true: every visit is old, so the whole patient record goes.
    // false: only the old visits go; the patient and their newer visits stay
    whole_record: g.old_visit_ids.length === g.total_visits,
    old_visits: g.old_visit_ids.length,
    attachments: g.old_visit_ids.reduce((n, id) => n + (files.get(id)?.count ?? 0), 0),
    old_visit_ids: g.old_visit_ids,
  }));
  return { cutoff, items };
}

/**
 * Deletes the old visits (and their attachments) of the given patients, checking the
 * 10-year rule again first. When that was the patient's whole record, the patient and their
 * follow-up removals are deleted too. Patients with nothing old are skipped.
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
    for (const visitId of p.old_visit_ids) await attachments.removeAllForVisit(visitId);
    const visits = await Visit.deleteMany({ visit_id: mongoose.trusted({ $in: p.old_visit_ids }) });
    totals.visits += visits.deletedCount;
    totals.attachments += p.attachments;
    if (p.whole_record) {
      await FollowUpDismissal.deleteMany({ patient_id: p.patient_id });
      await Patient.deleteOne({ patient_id: p.patient_id });
      totals.patients += 1;
    }
  }
  // counts only, never names or IDs
  console.log(
    `Deleted ${totals.visits} visits, ${totals.attachments} attachments and ${totals.patients} whole patient records past the ${RETENTION_YEARS}-year retention period`,
  );
  return totals;
}

module.exports = { RETENTION_YEARS, cutoffDate, findExpired, deleteExpired };
