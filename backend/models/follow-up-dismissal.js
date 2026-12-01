const mongoose = require('mongoose');
const { PATIENT_ID } = require('../constants/records');

// A patient the owner removed by hand from the follow-up list. It is tied to the specific
// denture visit or cleaning (service_date), so a newer denture or cleaning lists them again.
const followUpDismissalSchema = new mongoose.Schema(
  {
    patient_id: { type: String, required: true, match: PATIENT_ID },
    kind: { type: String, required: true, enum: ['Denture', 'Cleaning'] },
    service_date: { type: Date, required: true },
  },
  {
    strict: 'throw',
    collection: 'follow_up_dismissals',
    timestamps: { createdAt: 'dismissed_at', updatedAt: false },
  },
);

followUpDismissalSchema.index({ patient_id: 1, kind: 1, service_date: 1 }, { unique: true });

module.exports = mongoose.model('FollowUpDismissal', followUpDismissalSchema);
