'use strict';
const mongoose = require('mongoose');

const METHODS = ['bank_transfer', 'upi', 'cash', 'cheque', 'card', 'other'];

const paymentSchema = new mongoose.Schema(
  {
    businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true },
    vendorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor', default: null },
    amount: {
      type: Number,
      required: true,
      validate: { validator: (v) => Number.isSafeInteger(v) && v > 0, message: 'Amount must be positive integer paise' },
    },
    paidOn: { type: Date, required: true },
    method: { type: String, enum: METHODS, default: 'bank_transfer' },
    reference: { type: String, trim: true, maxlength: 100 },
    notes: { type: String, trim: true, maxlength: 500 },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

paymentSchema.index({ businessId: 1, paidOn: -1 });
paymentSchema.index({ businessId: 1, invoiceId: 1 });
paymentSchema.index({ businessId: 1, vendorId: 1 });

module.exports = mongoose.model('Payment', paymentSchema);
module.exports.METHODS = METHODS;
