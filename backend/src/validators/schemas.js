'use strict';
const { z, objectId, email, password, gstin, dateOnly, paise, page, limit, boolQuery } = require('./common');
const { STATUSES } = require('../models/Invoice');
const { METHODS } = require('../models/Payment');

const name = z.string().trim().min(1, 'Required').max(120);
const optText = (max) => z.string().trim().max(max).optional();

// ---------------- auth
const auth = {
  register: z.object({
    name,
    email,
    password,
    businessName: z.string().trim().min(2, 'Business name is required').max(200),
    gstin: gstin.optional(),
  }).strict(),
  login: z.object({ email, password: z.string().min(1).max(128) }).strict(),
  forgot: z.object({ email }).strict(),
  reset: z.object({ email, token: z.string().regex(/^[a-f0-9]{64}$/, 'Invalid token'), password }).strict(),
  changePassword: z.object({ currentPassword: z.string().min(1).max(128), newPassword: password }).strict(),
};

// ---------------- business / profile / team
const business = {
  update: z.object({
    name: z.string().trim().min(2).max(200).optional(),
    legalName: optText(200),
    gstin: gstin.optional(),
    address: optText(500),
    phone: z.string().trim().max(20).regex(/^[0-9+\-() ]*$/, 'Invalid phone number').optional(),
    email: z.union([email, z.literal('')]).optional(),
    settings: z.object({
      documentRetentionDays: z.number().int().min(30).max(3650).nullable().optional(),
      reminderEmailsEnabled: z.boolean().optional(),
      gstFiling: z.object({
        enabled: z.boolean().optional(),
        remindDaysBefore: z.number().int().min(0).max(15).optional(),
        returns: z.array(z.object({
          code: z.string().trim().min(1, 'Return name is required').max(20),
          label: optText(80),
          dayOfMonth: z.number().int().min(1).max(31),
          enabled: z.boolean().default(true),
        }).strict()).max(10).optional(),
      }).strict().optional(),
    }).strict().optional(),
  }).strict(),
  deleteAccount: z.object({ password: z.string().min(1).max(128), confirm: z.literal('DELETE') }).strict(),
};

const team = {
  invite: z.object({ name, email, role: z.enum(['owner', 'accountant']) }).strict(),
  update: z.object({ role: z.enum(['owner', 'accountant']).optional(), isActive: z.boolean().optional() }).strict(),
  profile: z.object({ name: name.optional(), notificationPrefs: z.object({ emailReminders: z.boolean() }).strict().optional() }).strict(),
  deleteSelf: z.object({ password: z.string().min(1).max(128) }).strict(),
};

// ---------------- invoices
const nullableStr = (max) => z.string().trim().max(max).nullable().optional();
const partyInput = z.object({
  name: nullableStr(200), gstin: z.string().trim().toUpperCase().max(15).nullable().optional(),
  address: nullableStr(500), email: nullableStr(200), phone: nullableStr(40),
}).strict();
const itemInput = z.object({
  description: nullableStr(500), hsnSac: nullableStr(12), quantity: z.number().min(0).max(1e9).nullable().optional(),
  unit: nullableStr(20), unitPrice: paise.nullable().optional(), taxRate: z.number().min(0).max(100).nullable().optional(),
  taxableValue: paise.nullable().optional(), lineTotal: paise.nullable().optional(),
}).strict();

const invoiceDataInput = z.object({
  vendor: partyInput.optional(),
  customer: partyInput.optional(),
  invoiceNumber: nullableStr(60),
  invoiceDate: dateOnly.nullable().optional(),
  dueDate: dateOnly.nullable().optional(),
  paymentTerms: nullableStr(200),
  poNumber: nullableStr(60),
  placeOfSupply: nullableStr(60),
  subtotal: paise.nullable().optional(),
  discount: paise.nullable().optional(),
  taxableValue: paise.nullable().optional(),
  cgst: paise.nullable().optional(),
  sgst: paise.nullable().optional(),
  igst: paise.nullable().optional(),
  cess: paise.nullable().optional(),
  otherCharges: paise.nullable().optional(),
  roundOff: paise.nullable().optional(),
  grandTotal: paise.nullable().optional(),
  items: z.array(itemInput).max(200).optional(),
}).strict();

const sortKeys = ['invoiceDate', 'dueDate', 'grandTotal', 'createdAt', 'vendorName'];
const invoice = {
  list: z.object({
    page,
    limit: limit(20, 100),
    search: z.string().trim().max(100).optional(),
    status: z.enum(STATUSES).optional(),
    paymentStatus: z.enum(['unpaid', 'partially_paid', 'paid', 'overdue']).optional(),
    vendorId: objectId.optional(),
    dateFrom: dateOnly.optional(),
    dateTo: dateOnly.optional(),
    minAmount: z.coerce.number().int().min(0).optional(), // paise
    maxAmount: z.coerce.number().int().min(0).optional(),
    sort: z.enum([...sortKeys, ...sortKeys.map((k) => `-${k}`)]).default('-createdAt'),
  }),
  update: z.object({
    data: invoiceDataInput.optional(),
    notes: z.string().max(2000).nullable().optional(),
    acknowledgeValidation: z.boolean().default(false),
    acknowledgeUnavailable: z.boolean().default(false),
    version: z.number().int().min(0).optional(),
  }).strict(),
  verify: z.object({
    acknowledgeDuplicate: z.boolean().default(false),
    acknowledgeValidation: z.boolean().default(false),
    acknowledgeUnavailable: z.boolean().default(false),
    version: z.number().int().min(0).optional(),
  }).strict(),
  reject: z.object({ reason: z.string().trim().max(500).optional() }).strict(),
};

// ---------------- vendors
const vendor = {
  list: z.object({
    page, limit: limit(20, 100), q: z.string().trim().max(100).optional(),
    sort: z.enum(['name', '-name', 'totalInvoiced', '-totalInvoiced', 'outstanding', '-outstanding', 'invoiceCount', '-invoiceCount']).default('-totalInvoiced'),
  }),
  update: z.object({
    name: z.string().trim().min(1).max(200).optional(),
    gstin: gstin.optional(),
    address: optText(500),
    email: z.union([email, z.literal('')]).optional(),
    phone: z.string().trim().max(40).optional(),
  }).strict(),
};

// ---------------- payments
const payment = {
  create: z.object({
    invoiceId: objectId,
    amount: z.number().int('Amount must be integer paise').positive('Amount must be greater than zero').max(1e13),
    paidOn: dateOnly.optional(),
    method: z.enum(METHODS).default('bank_transfer'),
    reference: optText(100),
    notes: optText(500),
  }).strict(),
  list: z.object({
    page, limit: limit(20, 100), invoiceId: objectId.optional(), vendorId: objectId.optional(),
    method: z.enum(METHODS).optional(), dateFrom: dateOnly.optional(), dateTo: dateOnly.optional(),
  }),
};

// ---------------- ai / notifications / analytics / admin
const ai = {
  chat: z.object({ message: z.string().trim().min(1, 'Message is required').max(1000), conversationId: objectId.optional() }).strict(),
};
const notification = { list: z.object({ page, limit: limit(20, 100), unreadOnly: boolQuery.optional() }) };
const analytics = {
  monthly: z.object({ months: z.coerce.number().int().min(1).max(36).default(12) }),
  vendors: z.object({ limit: z.coerce.number().int().min(1).max(50).default(10), dateFrom: dateOnly.optional(), dateTo: dateOnly.optional() }),
};
const exportsQuery = {
  // Same filters as the invoice list (without paging): the export contains what the user is looking at.
  invoices: invoice.list.omit({ page: true, limit: true }),
  gstSummary: z.object({ months: z.coerce.number().int().min(1).max(36).default(12) }),
};
const admin = {
  users: z.object({ page, limit: limit(25, 100), q: z.string().trim().max(100).optional() }),
  setActive: z.object({ isActive: z.boolean() }).strict(),
  failures: z.object({ page, limit: limit(25, 100) }),
  activity: z.object({ page, limit: limit(50, 200), action: z.string().max(80).optional() }),
};

module.exports = { auth, business, team, invoice, vendor, payment, ai, notification, analytics, exports: exportsQuery, admin };
