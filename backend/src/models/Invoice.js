'use strict';
const mongoose = require('mongoose');

const { Schema } = mongoose;

const STATUSES = ['uploaded', 'processing', 'review_required', 'verified', 'failed', 'rejected'];
const PAYMENT_STATUSES = ['unpaid', 'partially_paid', 'paid'];
// "overdue" is not stored: it is derived (dueDate < today AND balance > 0) at query time,
// so it can never go stale.

const paiseField = { type: Number, default: null, validate: { validator: (v) => v === null || Number.isSafeInteger(v), message: 'Amount must be integer paise' } };

const lineItemSchema = new Schema(
  {
    description: { type: String, maxlength: 500 },
    hsnSac: { type: String, maxlength: 12 },
    quantity: { type: Number, default: null }, // can be fractional (e.g. 2.5 kg)
    unit: { type: String, maxlength: 20 },
    unitPrice: paiseField,
    taxRate: { type: Number, default: null, min: 0, max: 100 }, // percent
    taxableValue: paiseField,
    lineTotal: paiseField,
  },
  { _id: false },
);

const partySchema = new Schema(
  {
    name: { type: String, maxlength: 200 },
    gstin: { type: String, maxlength: 15 },
    address: { type: String, maxlength: 500 },
    email: { type: String, maxlength: 200 },
    phone: { type: String, maxlength: 40 },
  },
  { _id: false },
);

/** The invoice content. Used twice: the immutable AI output and the current (possibly corrected) data. */
const invoiceDataSchema = new Schema(
  {
    vendor: { type: partySchema, default: () => ({}) },
    customer: { type: partySchema, default: () => ({}) },
    invoiceNumber: { type: String, maxlength: 60 },
    invoiceDate: Date,
    dueDate: Date,
    paymentTerms: { type: String, maxlength: 200 },
    poNumber: { type: String, maxlength: 60 },
    placeOfSupply: { type: String, maxlength: 60 },
    currency: { type: String, default: 'INR' },
    subtotal: paiseField,
    discount: paiseField,
    taxableValue: paiseField,
    cgst: paiseField,
    sgst: paiseField,
    igst: paiseField,
    cess: paiseField,
    otherCharges: paiseField,
    roundOff: paiseField,
    grandTotal: paiseField,
    items: { type: [lineItemSchema], default: [] },
  },
  { _id: false },
);

const validationIssueSchema = new Schema(
  {
    code: String,
    severity: { type: String, enum: ['error', 'warning', 'info'] },
    category: { type: String, enum: ['arithmetic', 'compliance', 'data_quality'] },
    field: String,
    message: String,
    expected: Schema.Types.Mixed,
    actual: Schema.Types.Mixed,
    difference: Schema.Types.Mixed,
  },
  { _id: false },
);

const invoiceSchema = new Schema(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    vendorId: { type: Schema.Types.ObjectId, ref: 'Vendor', default: null },
    status: { type: String, enum: STATUSES, default: 'uploaded' },

    // Pointer to the stored document — the binary itself never goes into MongoDB.
    document: {
      provider: { type: String, enum: ['local', 'cloudinary', 'none'] },
      key: String,
      originalName: { type: String, maxlength: 255 },
      mimeType: String,
      size: Number,
      sha256: String,
      purgedAt: Date, // set when retention policy removed the file
    },

    extraction: {
      method: { type: String, enum: ['llm_vision', 'pdf_text', 'ocr', 'manual', null], default: null },
      model: String,
      confidence: Number, // 0..1 overall
      // Array (not a Map): field paths contain dots ("vendor.gstin"), which Mongoose Map keys forbid.
      fieldConfidence: { type: [new Schema({ field: { type: String, maxlength: 80 }, confidence: { type: Number, min: 0, max: 1 } }, { _id: false })], default: [] },
      uncertainFields: { type: [String], default: [] },
      warnings: { type: [String], default: [] },
      raw: { type: invoiceDataSchema, default: undefined }, // ORIGINAL AI output — never edited
      documentText: { type: String, select: false, maxlength: 200000 }, // for RAG indexing
      attempts: { type: Number, default: 0 },
      durationMs: Number,
      error: String,
      startedAt: Date,
      processedAt: Date,
    },

    data: { type: invoiceDataSchema, default: () => ({}) }, // CURRENT data (AI output + user corrections)
    correctedFields: { type: [String], default: [] }, // fields where data differs from extraction.raw

    validation: {
      status: { type: String, enum: ['pending', 'passed', 'warnings', 'errors', 'unavailable'], default: 'pending' },
      issues: { type: [validationIssueSchema], default: [] },
      checkedAt: Date,
    },

    duplicate: {
      status: { type: String, enum: ['none', 'exact', 'possible'], default: 'none' },
      candidates: {
        type: [
          new Schema(
            {
              invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
              invoiceNumber: String,
              vendorName: String,
              score: Number,
              matchedFields: [String],
            },
            { _id: false },
          ),
        ],
        default: [],
      },
      acknowledgedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      acknowledgedAt: Date,
    },

    // Denormalised payment summary. Payments themselves live in the Payment collection;
    // amountPaid is maintained with atomic $inc guarded by a balance condition.
    amountPaid: { type: Number, default: 0, validate: Number.isSafeInteger },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'unpaid' },
    lastPaymentAt: Date,

    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedAt: Date,
    rejectedReason: { type: String, maxlength: 500 },
    notes: { type: String, maxlength: 2000 },
    indexedAt: Date, // when RAG chunks were last (re)built
  },
  { timestamps: true, optimisticConcurrency: true },
);

invoiceSchema.virtual('balance').get(function balance() {
  const total = this.data?.grandTotal;
  return total == null ? null : total - (this.amountPaid || 0);
});

invoiceSchema.index({ businessId: 1, status: 1, createdAt: -1 });
invoiceSchema.index({ businessId: 1, 'data.invoiceDate': -1 });
invoiceSchema.index({ businessId: 1, 'data.dueDate': 1, paymentStatus: 1 });
invoiceSchema.index({ businessId: 1, vendorId: 1 });
invoiceSchema.index({ businessId: 1, 'data.invoiceNumber': 1 });
invoiceSchema.index({ businessId: 1, 'document.sha256': 1 });

module.exports = mongoose.model('Invoice', invoiceSchema);
module.exports.STATUSES = STATUSES;
module.exports.PAYMENT_STATUSES = PAYMENT_STATUSES;
