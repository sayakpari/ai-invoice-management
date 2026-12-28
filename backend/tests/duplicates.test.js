'use strict';
const h = require('./helpers');
const { compare } = require('../src/services/duplicateService');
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

describe('duplicate scoring (unit)', () => {
  const base = { data: { invoiceNumber: 'INV-001', vendor: { name: 'Sharma Traders', gstin: 'X' }, grandTotal: 1180000, invoiceDate: new Date('2026-11-01') } };

  test('same vendor GSTIN + same normalised invoice number is an exact duplicate', () => {
    const r = compare(base, { data: { ...base.data, invoiceNumber: 'inv 001' } });
    expect(r.exact).toBe(true);
    expect(r.matchedFields).toEqual(expect.arrayContaining(['invoiceNumber', 'vendorGstin']));
  });

  test('identical file hash is an exact duplicate regardless of extracted fields', () => {
    const r = compare({ ...base, document: { sha256: 'abc' } }, { data: {}, document: { sha256: 'abc' } });
    expect(r.exact).toBe(true);
    expect(r.matchedFields).toContain('identicalFile');
  });

  test('one-character invoice-number typo with same vendor/amount/date scores as a possible duplicate', () => {
    const r = compare(base, { data: { ...base.data, invoiceNumber: 'INV-007' } });
    expect(r.exact).toBe(false);
    expect(r.score).toBeGreaterThanOrEqual(0.75);
  });

  test('different vendor GSTIN with the same invoice number is not a duplicate', () => {
    const r = compare(base, { data: { ...base.data, vendor: { name: 'Other Co', gstin: 'Y' }, grandTotal: 99, invoiceDate: new Date('2026-01-01') } });
    expect(r.exact).toBe(false);
    expect(r.score).toBeLessThan(0.75);
  });
});

describe('duplicate detection in the workflow', () => {
  test('exact duplicate is flagged, notified, and must be acknowledged to verify — never auto-deleted', async () => {
    const first = await h.createVerifiedInvoice(O.token);
    const dup = await h.uploadInvoice(O.token, { invoice: h.sampleInvoice({ invoiceNumber: 'st-2026-001' }) });
    expect(dup.duplicateStatus).toBe('exact');
    const detail = (await request(app).get(`/api/invoices/${dup.id}`).set(h.auth(O.token))).body;
    expect(detail.duplicate.candidates[0]).toMatchObject({ invoiceId: first.id, invoiceNumber: 'ST/2026/001' });
    expect(detail.duplicate.candidates[0].matchedFields).toEqual(expect.arrayContaining(['invoiceNumber', 'vendorGstin']));

    const notes = await request(app).get('/api/notifications').set(h.auth(O.token));
    expect(notes.body.items.map((n) => n.type)).toContain('duplicate_detected');

    const blocked = await request(app).post(`/api/invoices/${dup.id}/verify`).set(h.auth(O.token)).send({});
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('DUPLICATE_WARNING');
    expect(await h.models.Invoice.countDocuments()).toBe(2); // nothing deleted

    const ok = await request(app).post(`/api/invoices/${dup.id}/verify`).set(h.auth(O.token)).send({ acknowledgeDuplicate: true });
    expect(ok.status).toBe(200);
    expect(ok.body.duplicate.acknowledgedAt).toBeTruthy();
  });

  test('fuzzy: vendor without GSTIN, slightly different name and invoice number → possible duplicate', async () => {
    const inv = (overrides) => h.sampleInvoice({ vendor: { name: 'Sharma Traders Pvt Ltd', gstin: null }, ...overrides });
    await h.createVerifiedInvoice(O.token, inv({ invoiceNumber: 'ST-1045' }));
    const dup = await h.uploadInvoice(O.token, { invoice: inv({ invoiceNumber: 'ST-1046', vendor: { name: 'M/s Sharma Traders', gstin: null } }) });
    expect(dup.duplicateStatus).toBe('possible');
  });

  test('distinct invoices from the same vendor are not flagged', async () => {
    await h.createVerifiedInvoice(O.token);
    const other = await h.uploadInvoice(O.token, { invoice: h.sampleInvoice({ invoiceNumber: 'ST/2026/777', grandTotal: 4321000, invoiceDate: '2026-06-15' }) });
    expect(other.duplicateStatus).toBe('none');
  });

  test('the same file is flagged even when the AI could not read the second upload', async () => {
    const buffer = h.PDF_BYTES;
    const first = await h.uploadInvoice(O.token, { buffer });
    h.aiClient.extract.mockRejectedValueOnce(new AppError(502, 'AI_SERVICE_ERROR', 'Gemini API error 503'));
    const dup = await h.uploadInvoice(O.token, { buffer });
    const detail = (await request(app).get(`/api/invoices/${dup.id}`).set(h.auth(O.token))).body;
    expect(detail.status).toBe('failed');
    expect(detail.duplicate.status).toBe('exact');
    expect(detail.duplicate.candidates[0]).toMatchObject({ invoiceId: first.id });
    expect(detail.duplicate.candidates[0].matchedFields).toContain('identicalFile');
  });

  test('duplicates are never matched across businesses', async () => {
    const B = await h.registerOwner();
    await h.createVerifiedInvoice(B.token);
    const mine = await h.uploadInvoice(O.token);
    expect(mine.duplicateStatus).toBe('none');
  });
});
