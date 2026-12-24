'use strict';
const h = require('./helpers');
const AppError = require('../src/utils/AppError');

const { app, request, expect, describe, test, before, after, beforeEach } = h;

before(h.startDb);
after(h.stopDb);

let O;
beforeEach(async () => {
  await h.clearDb();
  h.resetAiMock();
  O = await h.registerOwner();
});

const upload = (buf, filename, type) => request(app).post('/api/invoices/upload').set(h.auth(O.token)).attach('file', buf, { filename, contentType: type });

describe('upload validation', () => {
  test('accepts PDF and PNG; rejects other types, spoofed content and missing files', async () => {
    expect((await upload(h.PDF_BYTES, 'a.pdf', 'application/pdf')).status).toBe(201);
    expect((await upload(h.PNG_BYTES, 'a.png', 'image/png')).status).toBe(201);
    const exe = await upload(Buffer.from('MZ\x90\x00 fake executable content'), 'invoice.pdf', 'application/pdf');
    expect(exe.status).toBe(400);
    expect(exe.body.error.code).toBe('UNSUPPORTED_FILE');
    const txt = await upload(Buffer.from('hello'), 'notes.txt', 'text/plain');
    expect(txt.status).toBe(400);
    const mismatch = await upload(h.PNG_BYTES, 'fake.pdf', 'application/pdf'); // PNG bytes named .pdf
    expect(mismatch.status).toBe(400);
    const none = await request(app).post('/api/invoices/upload').set(h.auth(O.token));
    expect(none.status).toBe(400);
  });

  test('if the invoice record cannot be saved, the stored file is deleted (no orphans)', async () => {
    const fsp = require('fs/promises');
    const path = require('path');
    const env = require('../src/config/env');
    const listFiles = async () => {
      const dir = path.join(env.LOCAL_STORAGE_DIR, String(O.business.id));
      return fsp.readdir(dir).catch(() => []);
    };
    const before = await listFiles();
    const spy = h.spyOn(h.models.Invoice, 'create').mockRejectedValueOnce(new Error('database write failed'));
    try {
      const res = await upload(h.uniquePdf(), 'a.pdf', 'application/pdf');
      expect(res.status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(await listFiles()).toEqual(before);
    expect(await h.models.Invoice.countDocuments({ businessId: O.business.id })).toBe(0);
  });

  test('rejects files above the size limit', async () => {
    const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(11 * 1024 * 1024, 32)]);
    const res = await upload(big, 'big.pdf', 'application/pdf');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/too large/i);
  });
});

describe('extraction → review → verify workflow', () => {
  test('upload is processed into review_required with original AI output stored separately', async () => {
    const up = await h.uploadInvoice(O.token);
    expect(up.status).toBe('review_required');
    const inv = (await request(app).get(`/api/invoices/${up.id}`).set(h.auth(O.token))).body;
    expect(inv.data.invoiceNumber).toBe('ST/2026/001');
    expect(inv.extraction.raw.grandTotal).toBe(1180000);
    expect(inv.extraction.method).toBe('llm_vision');
    expect(inv.validation.status).toBe('passed');
    expect(inv.extraction.fieldConfidence).toEqual({ invoiceNumber: 0.98, grandTotal: 0.97, 'vendor.name': 0.9, 'vendor.gstin': 0.6 });
    expect(inv.paymentStatus).toBeNull(); // not a financial record until verified
    expect(h.aiClient.extract).toHaveBeenCalledTimes(1);
  });

  test('user corrections are tracked while the raw extraction stays immutable', async () => {
    const up = await h.uploadInvoice(O.token);
    const res = await request(app).put(`/api/invoices/${up.id}`).set(h.auth(O.token))
      .send({ data: { invoiceNumber: 'ST/2026/001-A', vendor: { name: 'Sharma Traders Pvt Ltd' } } });
    expect(res.status).toBe(200);
    expect(res.body.data.invoiceNumber).toBe('ST/2026/001-A');
    expect(res.body.data.vendor.gstin).toBe(h.GSTIN.vendorMH); // untouched sibling fields preserved
    expect(res.body.extraction.raw.invoiceNumber).toBe('ST/2026/001');
    expect(res.body.correctedFields).toEqual(expect.arrayContaining(['invoiceNumber', 'vendor.name']));
    expect(h.aiClient.validate).toHaveBeenCalledTimes(2); // re-validated after edit
  });

  test('optimistic concurrency: a stale version is rejected with 409', async () => {
    const up = await h.uploadInvoice(O.token);
    const cur = (await request(app).get(`/api/invoices/${up.id}`).set(h.auth(O.token))).body;
    const first = await request(app).put(`/api/invoices/${up.id}`).set(h.auth(O.token)).send({ notes: 'one', version: cur.version });
    expect(first.status).toBe(200);
    const stale = await request(app).put(`/api/invoices/${up.id}`).set(h.auth(O.token)).send({ notes: 'two', version: cur.version });
    expect(stale.status).toBe(409);
  });

  test('verify requires the essential fields', async () => {
    const up = await h.uploadInvoice(O.token, { invoice: h.sampleInvoice({ invoiceNumber: null, grandTotal: null }) });
    const res = await request(app).post(`/api/invoices/${up.id}/verify`).set(h.auth(O.token)).send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('MISSING_REQUIRED_FIELDS');
    expect(res.body.error.details).toEqual(expect.arrayContaining(['invoiceNumber', 'grandTotal']));
  });

  test('GST validation errors must be acknowledged before verifying', async () => {
    h.aiClient.validate.mockResolvedValue({
      status: 'errors',
      issues: [{ code: 'TOTAL_MISMATCH', severity: 'error', category: 'arithmetic', field: 'grandTotal', message: 'Grand total differs by ₹200.00', expected: 1180000, actual: 1200000, difference: 20000 }],
    });
    const up = await h.uploadInvoice(O.token, { invoice: h.sampleInvoice({ grandTotal: 1200000 }) });
    const blocked = await request(app).post(`/api/invoices/${up.id}/verify`).set(h.auth(O.token)).send({});
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('VALIDATION_WARNING');
    expect(blocked.body.error.details[0].difference).toBe(20000);
    const ok = await request(app).post(`/api/invoices/${up.id}/verify`).set(h.auth(O.token)).send({ acknowledgeValidation: true });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('verified');
    expect(['unpaid', 'overdue']).toContain(ok.body.paymentStatus);
  });

  test('verify creates/links a vendor by GSTIN and reuses it for later invoices', async () => {
    const a = await h.createVerifiedInvoice(O.token);
    const b = await h.createVerifiedInvoice(O.token, h.sampleInvoice({ invoiceNumber: 'ST/2026/099', vendor: { name: 'SHARMA TRADERS', gstin: h.GSTIN.vendorMH }, grandTotal: 500000, invoiceDate: '2026-11-20' }));
    expect(a.vendorId).toBeTruthy();
    expect(b.vendorId).toBe(a.vendorId);
    const vendors = await request(app).get('/api/vendors').set(h.auth(O.token));
    expect(vendors.body.items).toHaveLength(1);
    expect(vendors.body.items[0]).toMatchObject({ invoiceCount: 2, totalInvoiced: 1680000, outstanding: 1680000 });
  });

  test('AI failure marks the invoice failed with a clear error; retry succeeds', async () => {
    h.aiClient.extract.mockRejectedValueOnce(new AppError(502, 'AI_SERVICE_ERROR', 'Model returned invalid JSON'));
    const up = await h.uploadInvoice(O.token);
    const failed = (await request(app).get(`/api/invoices/${up.id}`).set(h.auth(O.token))).body;
    expect(failed.status).toBe('failed');
    expect(failed.extraction.error).toBe('Model returned invalid JSON');
    const notes = await request(app).get('/api/notifications').set(h.auth(O.token));
    expect(notes.body.items.map((n) => n.type)).toContain('processing_failed');

    const retry = await request(app).post(`/api/invoices/${up.id}/reprocess`).set(h.auth(O.token));
    expect(retry.status).toBe(202);
    const afterRetry = (await request(app).get(`/api/invoices/${up.id}`).set(h.auth(O.token))).body;
    expect(afterRetry.status).toBe('review_required');
    expect(afterRetry.extraction.attempts).toBe(2);
  });

  test('AI service unreachable is handled (failed state, no crash)', async () => {
    h.aiClient.extract.mockRejectedValueOnce(new AppError(503, 'AI_SERVICE_UNAVAILABLE', 'AI service is unreachable'));
    const up = await h.uploadInvoice(O.token);
    expect(up.status).toBe('failed');
  });

  test('manual data entry after a failed extraction moves the invoice to review', async () => {
    h.aiClient.extract.mockRejectedValueOnce(new AppError(502, 'AI_SERVICE_ERROR', 'unreadable'));
    const up = await h.uploadInvoice(O.token);
    const res = await request(app).put(`/api/invoices/${up.id}`).set(h.auth(O.token)).send({ data: h.sampleInvoice() });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('review_required');
    expect(res.body.extraction.method).toBe('manual');
  });

  test('reject keeps the record but excludes it from financials', async () => {
    const up = await h.uploadInvoice(O.token);
    const res = await request(app).post(`/api/invoices/${up.id}/reject`).set(h.auth(O.token)).send({ reason: 'Not our invoice' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('rejected');
    const ov = await request(app).get('/api/analytics/overview').set(h.auth(O.token));
    expect(ov.body.cards.totalInvoiced).toBe(0);
  });

  test('delete removes invoice, its payments and the stored document', async () => {
    const inv = await h.createVerifiedInvoice(O.token);
    await request(app).post('/api/payments').set(h.auth(O.token)).send({ invoiceId: inv.id, amount: 1000 });
    const doc = await request(app).get(`/api/invoices/${inv.id}/document`).set(h.auth(O.token));
    expect(doc.status).toBe(200);
    expect(doc.headers['content-type']).toBe('application/pdf');
    expect(doc.headers['cache-control']).toBe('private, no-store');

    const stored = await h.models.Invoice.findById(inv.id).lean();
    const del = await request(app).delete(`/api/invoices/${inv.id}`).set(h.auth(O.token));
    expect(del.body).toEqual({ deleted: true, paymentsDeleted: 1 });
    expect(await h.models.Payment.countDocuments()).toBe(0);
    const fs = require('fs');
    const path = require('path');
    expect(fs.existsSync(path.join(process.env.LOCAL_STORAGE_DIR, stored.document.key))).toBe(false);
  });
});

describe('listing, search, filters, sorting, pagination', () => {
  beforeEach(async () => {
    await h.createVerifiedInvoice(O.token, h.sampleInvoice({ invoiceNumber: 'A-1', grandTotal: 500000, invoiceDate: '2026-10-05', dueDate: '2026-10-20' }));
    await h.createVerifiedInvoice(O.token, h.sampleInvoice({ invoiceNumber: 'B-2', grandTotal: 2500000, invoiceDate: '2026-11-05', dueDate: '2099-01-01', vendor: { name: 'Gupta Electricals', gstin: h.GSTIN.vendorKA } }));
    await h.uploadInvoice(O.token, { invoice: h.sampleInvoice({ invoiceNumber: 'C-3', grandTotal: 900000, invoiceDate: '2026-11-10' }) });
  });

  test('search by vendor name / invoice number', async () => {
    const r1 = await request(app).get('/api/invoices?search=gupta').set(h.auth(O.token));
    expect(r1.body.items.map((i) => i.invoiceNumber)).toEqual(['B-2']);
    const r2 = await request(app).get('/api/invoices?search=C-3').set(h.auth(O.token));
    expect(r2.body.items).toHaveLength(1);
  });

  test('filters: status, paymentStatus=overdue, amount range, date range', async () => {
    expect((await request(app).get('/api/invoices?status=review_required').set(h.auth(O.token))).body.items).toHaveLength(1);
    const overdue = await request(app).get('/api/invoices?paymentStatus=overdue').set(h.auth(O.token));
    expect(overdue.body.items.map((i) => i.invoiceNumber)).toEqual(['A-1']);
    expect(overdue.body.items[0].paymentStatus).toBe('overdue');
    const big = await request(app).get('/api/invoices?minAmount=1000000').set(h.auth(O.token));
    expect(big.body.items.map((i) => i.invoiceNumber)).toEqual(['B-2']);
    const nov = await request(app).get('/api/invoices?dateFrom=2026-11-01&dateTo=2026-11-30').set(h.auth(O.token));
    expect(nov.body.items).toHaveLength(2);
  });

  test('sorting and pagination', async () => {
    const sorted = await request(app).get('/api/invoices?sort=-grandTotal').set(h.auth(O.token));
    expect(sorted.body.items.map((i) => i.grandTotal)).toEqual([2500000, 900000, 500000]);
    const p2 = await request(app).get('/api/invoices?sort=grandTotal&limit=2&page=2').set(h.auth(O.token));
    expect(p2.body.items.map((i) => i.grandTotal)).toEqual([2500000]);
    expect(p2.body.pagination).toMatchObject({ page: 2, limit: 2, total: 3, pages: 2 });
  });
});
