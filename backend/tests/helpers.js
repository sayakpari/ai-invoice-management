'use strict';
/**
 * Shared test harness: in-memory MongoDB, app instance, user factories, and an AI-service mock.
 * Require this file FIRST in every test file: it sets the test environment before config loads.
 * The ai-service is replaced by jest-mock functions (no network calls in backend tests).
 */
require('./setupEnv');
const { fn, spyOn } = require('jest-mock');
const { expect } = require('expect');
const { describe, test, before, after, beforeEach } = require('node:test');
const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const request = require('supertest');
const createApp = require('../src/app');
const models = require('../src/models');
const aiClient = require('../src/services/aiClient');
const invoiceService = require('../src/services/invoiceService');
const { checksumChar } = require('../src/utils/gstin');

let mongo;
const app = createApp();
invoiceService.runtime.inline = true; // await background processing so tests are deterministic

function makeGstin(stateCode, pan, entity = '1') {
  const first14 = `${stateCode}${pan}${entity}Z`;
  return first14 + checksumChar(first14);
}

const GSTIN = {
  vendorMH: makeGstin('27', 'AAPFU0939F'),
  vendorKA: makeGstin('29', 'ABCDE1234F'),
  buyerMH: makeGstin('27', 'AAACS1234A'),
  other: makeGstin('07', 'AAACR5055K'),
};

async function startDb() {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all(Object.values(models).map((m) => m.syncIndexes()));
}

async function stopDb() {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
}

async function clearDb() {
  await Promise.all(Object.values(models).map((m) => m.deleteMany({})));
}

let counter = 0;
async function registerOwner(overrides = {}) {
  counter += 1;
  const body = {
    name: 'Owner User',
    email: `owner${counter}_${Date.now()}@example.com`,
    password: 'Passw0rd!',
    businessName: `Business ${counter}`,
    gstin: GSTIN.buyerMH,
    ...overrides,
  };
  const res = await request(app).post('/api/auth/register').send(body);
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...res.body, password: body.password, email: body.email };
}

/** Create a staff member directly via the team invite API, then set their password via the invite token. */
async function addMember(owner, role = 'accountant') {
  counter += 1;
  const email = `staff${counter}_${Date.now()}@example.com`;
  const inv = await request(app).post('/api/business/team').set(auth(owner.token)).send({ name: 'Staff', email, role });
  if (inv.status !== 201) throw new Error(`invite failed: ${inv.status} ${JSON.stringify(inv.body)}`);
  const url = new URL(inv.body.inviteUrl);
  const reset = await request(app).post('/api/auth/reset-password').send({ email, token: url.searchParams.get('token'), password: 'Staff1234!' });
  if (reset.status !== 200) throw new Error(`invite accept failed: ${JSON.stringify(reset.body)}`);
  const login = await request(app).post('/api/auth/login').send({ email, password: 'Staff1234!' });
  return { ...login.body, email };
}

const auth = (token) => ({ Authorization: `Bearer ${token}` });

const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);

/** A realistic intra-state invoice (CGST+SGST @18%): taxable 10,000 + 900 + 900 = 11,800. Amounts in paise. */
function sampleInvoice(overrides = {}) {
  return {
    vendor: { name: 'Sharma Traders', gstin: GSTIN.vendorMH, address: 'Pune, Maharashtra', email: null, phone: null },
    customer: { name: 'Test Buyer', gstin: GSTIN.buyerMH, address: 'Mumbai', email: null, phone: null },
    invoiceNumber: 'ST/2026/001',
    invoiceDate: '2026-11-01',
    dueDate: '2026-12-01',
    paymentTerms: 'Net 30',
    poNumber: null,
    placeOfSupply: 'Maharashtra (27)',
    subtotal: 1000000,
    discount: null,
    taxableValue: 1000000,
    cgst: 90000,
    sgst: 90000,
    igst: null,
    cess: null,
    otherCharges: null,
    roundOff: null,
    grandTotal: 1180000,
    items: [{ description: 'Steel rods 12mm', hsnSac: '7214', quantity: 100, unit: 'kg', unitPrice: 10000, taxRate: 18, taxableValue: 1000000, lineTotal: 1180000 }],
    ...overrides,
  };
}

function extractionResult(invoice = sampleInvoice(), extra = {}) {
  return {
    invoice,
    method: 'llm_vision',
    model: 'test-model',
    confidence: 0.93,
    // Same shape the real ai-service returns: dotted field paths (regression: Mongoose Map rejected these).
    fieldConfidence: { invoiceNumber: 0.98, grandTotal: 0.97, 'vendor.name': 0.9, 'vendor.gstin': 0.6 },
    uncertainFields: [],
    warnings: [],
    documentText: `TAX INVOICE ${invoice.vendor?.name} ${invoice.invoiceNumber} Steel rods 12mm`,
    ...extra,
  };
}

/** Default AI mock: extraction returns sampleInvoice, validation passes, embeddings unavailable. */
function resetAiMock() {
  for (const m of ['extract', 'validate', 'embed', 'plan', 'answer', 'health']) aiClient[m] = fn();
  aiClient.extract.mockResolvedValue(extractionResult());
  aiClient.validate.mockResolvedValue({ status: 'passed', issues: [] });
  aiClient.embed.mockRejectedValue(Object.assign(new Error('Embedding provider not configured'), { status: 503 }));
  aiClient.plan.mockResolvedValue({ plan: { intent: 'help' }, planner: 'rules' });
  aiClient.answer.mockImplementation(async ({ facts }) => ({ answer: `ANSWER: ${facts.title}`, mode: 'template', grounded: true }));
  aiClient.health.mockResolvedValue({ status: 'ok' });
}

let uploadSeq = 0;
/** Each call uploads DIFFERENT bytes (unique PDF comment) so identical-file duplicate detection is not triggered by accident. */
function uniquePdf() {
  uploadSeq += 1;
  return Buffer.concat([PDF_BYTES, Buffer.from(`% upload ${uploadSeq} ${Date.now()}
`)]);
}

async function uploadInvoice(token, { invoice, buffer = uniquePdf(), filename = 'invoice.pdf', type = 'application/pdf' } = {}) {
  if (invoice) aiClient.extract.mockResolvedValueOnce(extractionResult(invoice));
  const res = await request(app).post('/api/invoices/upload').set(auth(token)).attach('file', buffer, { filename, contentType: type });
  if (res.status !== 201) throw new Error(`upload failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

async function createVerifiedInvoice(token, invoice = sampleInvoice()) {
  const up = await uploadInvoice(token, { invoice });
  const res = await request(app).post(`/api/invoices/${up.id}/verify`).set(auth(token)).send({ acknowledgeDuplicate: true, acknowledgeValidation: true });
  if (res.status !== 200) throw new Error(`verify failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

module.exports = {
  fn, spyOn, expect, describe, test, before, after, beforeEach,
  app, request, startDb, stopDb, clearDb, registerOwner, addMember, auth, GSTIN, makeGstin,
  PDF_BYTES, PNG_BYTES, sampleInvoice, extractionResult, resetAiMock, uniquePdf, uploadInvoice, createVerifiedInvoice, aiClient, models,
};
