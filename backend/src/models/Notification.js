'use strict';
const mongoose = require('mongoose');

const TYPES = [
  'payment_due_soon',
  'payment_due_tomorrow',
  'payment_due_today',
  'payment_overdue',
  'processing_failed',
  'processing_complete',
  'duplicate_detected',
  'gst_filing_due',
  'system',
];

const notificationSchema = new mongoose.Schema(
  {
    businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // null = all business users
    type: { type: String, enum: TYPES, required: true },
    title: { type: String, required: true, maxlength: 200 },
    message: { type: String, required: true, maxlength: 1000 },
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
    // Idempotency key, e.g. "<invoiceId>:due_3d". Unique per business => a reminder stage
    // can only ever be created once, even if the job runs twice concurrently.
    dedupeKey: { type: String },
    readBy: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    email: {
      status: { type: String, enum: ['not_requested', 'pending', 'sent', 'failed', 'skipped'], default: 'not_requested' },
      attempts: { type: Number, default: 0 },
      nextAttemptAt: Date,
      lastError: { type: String, maxlength: 500 },
      sentAt: Date,
      recipients: { type: [String], default: [] },
    },
  },
  { timestamps: true },
);

notificationSchema.index(
  { businessId: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } },
);
notificationSchema.index({ businessId: 1, createdAt: -1 });
notificationSchema.index({ 'email.status': 1, 'email.nextAttemptAt': 1 });

module.exports = mongoose.model('Notification', notificationSchema);
module.exports.TYPES = TYPES;
