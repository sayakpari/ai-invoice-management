'use strict';
const mongoose = require('mongoose');

/** One counter per limit window, e.g. "app:2026-12-28". MongoDB deletes it after expiresAt. */
const aiUsageSchema = new mongoose.Schema({
  _id: String,
  count: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });

aiUsageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('AiUsage', aiUsageSchema);
