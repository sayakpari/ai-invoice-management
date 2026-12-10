'use strict';
const mongoose = require('mongoose');

const vendorSchema = new mongoose.Schema(
  {
    businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    normalizedName: { type: String, required: true }, // lowercase, punctuation/suffix-stripped, for matching
    gstin: { type: String, trim: true, uppercase: true, maxlength: 15 },
    address: { type: String, trim: true, maxlength: 500 },
    email: { type: String, trim: true, lowercase: true, maxlength: 200 },
    phone: { type: String, trim: true, maxlength: 40 },
  },
  { timestamps: true },
);

// A GSTIN identifies one vendor within a business. Partial index: vendors without GSTIN are allowed.
vendorSchema.index(
  { businessId: 1, gstin: 1 },
  { unique: true, partialFilterExpression: { gstin: { $type: 'string' } } },
);
vendorSchema.index({ businessId: 1, normalizedName: 1 });

module.exports = mongoose.model('Vendor', vendorSchema);
