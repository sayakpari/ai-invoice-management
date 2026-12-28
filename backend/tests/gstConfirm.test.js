'use strict';
/** GST check that could not run, and edits that break a verified invoice: both need the user's confirmation. */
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

const down = () => h.aiClient.validate.mockRejectedValue(new AppError(503, 'AI_SERVICE_UNAVAILABLE', 'AI service timed out'));
const up = () => h.aiClient.validate.mockResolvedValue({ status: 'passed', issues: [] });
const issue = (message = 'Grand total differs by ₹700.00') => ({ code: 'TOTAL_MISMATCH', severity: 'error', category: 'arithmetic', field: 'grandTotal', message });
const gstError = (...issues) => h.aiClient.validate.mockResolvedValue({ status: 'errors', issues });
const verify = (id, body = {}) => request(app).post(`/api/invoices/${id}/verify`).set(h.auth(O.token)).send(body);
const edit = (id, body) => request(app).put(`/api/invoices/${id}`).set(h.auth(O.token)).send(body);
const stored = (id) => h.models.Invoice.findById(id).lean();
const lastLog = (action) => h.models.ActivityLog.findOne({ action }).sort({ createdAt: -1, _id: -1 }).lean();

describe('verify when the GST check did not run before', () => {
  let id;
  beforeEach(async () => {
    down();
    id = (await h.uploadInvoice(O.token)).id;
    expect((await stored(id)).validation.status).toBe('unavailable');
    h.aiClient.validate.mockClear();
  });

  test('runs it again, waiting for the service to wake', async () => {
    up();
    const res = await verify(id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'verified', validation: { status: 'passed' } });
    expect(h.aiClient.validate).toHaveBeenCalledTimes(1);
    expect(h.aiClient.validate.mock.calls[0][2]).toEqual({ waitForWake: true });
  });

  test('errors found by that check must be confirmed, and are saved for the user to see', async () => {
    gstError(issue());
    const res = await verify(id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('VALIDATION_WARNING');
    expect((await stored(id)).validation.issues[0].code).toBe('TOTAL_MISMATCH');
    // Confirming "no GST check" is not confirming errors.
    expect((await verify(id, { acknowledgeUnavailable: true })).body.error.code).toBe('VALIDATION_WARNING');
    expect((await verify(id, { acknowledgeValidation: true })).body.status).toBe('verified');
  });

  test('still unavailable: needs its own confirmation, which is logged', async () => {
    for (const body of [{}, { acknowledgeValidation: true, acknowledgeDuplicate: true }]) {
      const blocked = await verify(id, body);
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe('VALIDATION_UNAVAILABLE');
    }
    expect((await stored(id)).status).toBe('review_required');

    const ok = await verify(id, { acknowledgeUnavailable: true });
    expect(ok.body).toMatchObject({ status: 'verified', validation: { status: 'unavailable' } });
    expect(h.aiClient.validate.mock.calls.at(-1)[2]).toEqual({ waitForWake: false }); // already waited once
    const log = await lastLog('invoice.verified');
    expect(log.meta.acknowledgedUnavailable).toBe(true);
    expect(log.summary).toMatch(/without a GST check/);
  });

  test('a check that already ran is not repeated', async () => {
    up();
    const fine = (await h.uploadInvoice(O.token, { invoice: h.sampleInvoice({ invoiceNumber: 'OTHER-9', grandTotal: 500000, invoiceDate: '2026-08-01' }) })).id;
    h.aiClient.validate.mockClear();
    expect((await verify(fine, { acknowledgeDuplicate: true })).status).toBe(200);
    expect(h.aiClient.validate).not.toHaveBeenCalled();
  });
});

describe('editing a verified invoice', () => {
  let id;
  beforeEach(async () => { id = (await h.createVerifiedInvoice(O.token)).id; });

  test('an edit that causes GST errors changes nothing until it is confirmed, then it is logged', async () => {
    gstError(issue());
    const blocked = await edit(id, { data: { grandTotal: 1250000, vendor: { name: 'Changed Name' } } });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatchObject({ code: 'VALIDATION_WARNING', details: [{ code: 'TOTAL_MISMATCH' }] });
    expect(await stored(id)).toMatchObject({ data: { grandTotal: 1180000, vendor: { name: 'Sharma Traders' } }, validation: { status: 'passed' } });
    expect(await h.models.Vendor.countDocuments()).toBe(1);
    expect(await lastLog('invoice.updated')).toBeNull();

    const ok = await edit(id, { data: { grandTotal: 1250000 }, acknowledgeValidation: true });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'verified', data: { grandTotal: 1250000 }, validation: { status: 'errors' } });
    const log = await lastLog('invoice.updated');
    expect(String(log.userId)).toBe(O.user.id);
    expect(log.summary).toMatch(/saved with 1 GST error confirmed \(TOTAL_MISMATCH\)/);
    expect(log.meta).toMatchObject({ acknowledgedValidation: true, gstErrors: [{ code: 'TOTAL_MISMATCH', message: 'Grand total differs by ₹700.00' }] });

    // The confirmed error is still there: an unrelated edit does not ask again, a new error does.
    expect((await edit(id, { data: { paymentTerms: 'Net 45' } })).status).toBe(200);
    expect((await lastLog('invoice.updated')).meta.acknowledgedValidation).toBeUndefined();
    gstError(issue(), { ...issue('CGST and SGST must be equal'), code: 'CGST_SGST_UNEQUAL' });
    const again = await edit(id, { data: { cgst: 80000 } });
    expect(again.body.error.details.map((d) => d.code)).toEqual(['CGST_SGST_UNEQUAL']);
  });

  test('an edit that cannot be checked must be confirmed too', async () => {
    down();
    const blocked = await edit(id, { data: { grandTotal: 1250000 } });
    expect(blocked.body.error.code).toBe('VALIDATION_UNAVAILABLE');
    expect(h.aiClient.validate.mock.calls.at(-1)[2]).toEqual({ waitForWake: true });
    expect((await stored(id)).data.grandTotal).toBe(1180000);
    expect((await edit(id, { data: { grandTotal: 1250000 }, acknowledgeUnavailable: true })).status).toBe(200);
    expect((await lastLog('invoice.updated')).meta.acknowledgedUnavailable).toBe(true);
  });

  test('harmless edits, notes and edits before verification do not ask', async () => {
    expect((await edit(id, { data: { paymentTerms: 'Net 60' } })).status).toBe(200);
    down();
    expect((await edit(id, { notes: 'checked by phone' })).status).toBe(200);
    gstError(issue());
    const draft = (await h.uploadInvoice(O.token)).id;
    expect((await edit(draft, { data: { grandTotal: 1250000 } })).status).toBe(200);
  });

  test('a payment recorded while the GST check is waiting still counts', async () => {
    h.aiClient.validate.mockImplementationOnce(async () => {
      const pay = await request(app).post('/api/payments').set(h.auth(O.token)).send({ invoiceId: id, amount: 1180000 });
      expect(pay.status).toBe(201);
      return { status: 'passed', issues: [] };
    });
    const res = await edit(id, { data: { paymentTerms: 'Net 45' } });
    expect(res.body.paymentStatus).toBe('paid');
    expect((await stored(id)).amountPaid).toBe(1180000);
  });
});
