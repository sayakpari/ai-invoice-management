'use strict';
const mongoose = require('mongoose');

const businessSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    legalName: { type: String, trim: true, maxlength: 200 },
    gstin: { type: String, trim: true, uppercase: true, maxlength: 15 },
    stateCode: { type: String, maxlength: 2 }, // derived from GSTIN
    address: { type: String, trim: true, maxlength: 500 },
    phone: { type: String, trim: true, maxlength: 20 },
    email: { type: String, trim: true, lowercase: true, maxlength: 200 },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    settings: {
      // null = keep original documents forever. Otherwise stored files older than N days are purged
      // (extracted financial data is kept for accounting records).
      documentRetentionDays: { type: Number, min: 30, max: 3650, default: null },
      reminderEmailsEnabled: { type: Boolean, default: false }, // explicit opt-in (consent)
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model('Business', businessSchema);
