const express = require('express');
const FollowUpDismissal = require('../models/follow-up-dismissal');
const Patient = require('../models/patient');
const { PATIENT_ID } = require('../constants/records');
const { ValidationError } = require('../validation');

const router = express.Router();
const KINDS = ['Denture', 'Cleaning'];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function dismissalInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError({ _: 'Expected a JSON object' });
  }
  const allowed = ['patient_id', 'kind', 'service_date'];
  if (Object.keys(body).some((k) => !allowed.includes(k))) {
    throw new ValidationError({ _: 'Unexpected fields in request' });
  }
  const errors = {};
  const { patient_id: patientId, kind, service_date: serviceDate } = body;
  if (typeof patientId !== 'string' || !PATIENT_ID.test(patientId))
    errors.patient_id = 'Invalid patient ID.';
  if (!KINDS.includes(kind)) errors.kind = 'Invalid follow-up type.';
  const date =
    typeof serviceDate === 'string' && ISO_DATE.test(serviceDate)
      ? new Date(`${serviceDate}T00:00:00Z`)
      : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== serviceDate) {
    errors.service_date = 'Invalid date.';
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { patient_id: patientId, kind, service_date: date };
}

// the owner removes a patient from the follow-up list by hand. saving it twice is fine
// (upsert), so a double click doesn't cause an error
router.post('/dismissals', async (req, res, next) => {
  try {
    const input = dismissalInput(req.body);
    if (!(await Patient.exists({ patient_id: input.patient_id }))) {
      return res.status(404).json({ error: 'Patient not found' });
    }
    await FollowUpDismissal.updateOne(input, { $setOnInsert: input }, { upsert: true });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

/** Removes the follow-ups the owner dismissed from a saved retention result. */
async function withoutDismissed(result) {
  const followUps = result?.payload?.follow_ups;
  if (!Array.isArray(followUps) || !followUps.length) return result;
  const dismissed = await FollowUpDismissal.find(
    {},
    { patient_id: 1, kind: 1, service_date: 1 },
  ).lean();
  const keys = new Set(
    dismissed.map((d) => `${d.patient_id}|${d.kind}|${d.service_date.toISOString().slice(0, 10)}`),
  );
  result.payload.follow_ups = followUps.filter(
    (f) => !keys.has(`${f.patient_id}|${f.kind}|${f.service_date}`),
  );
  return result;
}

module.exports = { router, withoutDismissed };
