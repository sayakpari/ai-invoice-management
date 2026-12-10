'use strict';
const mongoose = require('mongoose');

/** Append-only audit trail. Never stores secrets or document contents. */
const activityLogSchema = new mongoose.Schema(
  {
    businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', default: null },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    action: { type: String, required: true, maxlength: 80 }, // e.g. "invoice.verified"
    entityType: { type: String, maxlength: 40 },
    entityId: { type: mongoose.Schema.Types.ObjectId },
    summary: { type: String, maxlength: 300 },
    meta: mongoose.Schema.Types.Mixed,
    ip: { type: String, maxlength: 64 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

activityLogSchema.index({ businessId: 1, createdAt: -1 });
activityLogSchema.index({ action: 1, createdAt: -1 });

module.exports = mongoose.model('ActivityLog', activityLogSchema);
