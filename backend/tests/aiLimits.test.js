'use strict';
/** Limits on AI document reading: per user per minute, per business per day, whole app per day. */
const h = require('./helpers');
const env = require('../src/config/env');
const aiLimits = require('../src/services/aiLimitService');

const { app, request, expect, describe, test, before, after, beforeEach, spyOn } = h;
const KEYS = ['AI_READS_PER_USER_PER_MINUTE', 'AI_READS_PER_BUSINESS_PER_DAY', 'AI_READS_PER_DAY_TOTAL'];
const original = KEYS.map((k) => env[k]);
const setLimits = (...values) => KEYS.forEach((k, i) => { env[k] = values[i]; });

before(h.startDb);
after(async () => {
  setLimits(...original);
  await h.stopDb();
});

let O;
beforeEach(async () => {
  await h.clearDb();
  h.resetAiMock();
  setLimits(100, 100, 100);
  O = await h.registerOwner();
});

const get = async (id) => (await request(app).get(`/api/invoices/${id}`).set(h.auth(O.token))).body;
const reprocess = (id, token = O.token) => request(app).post(`/api/invoices/${id}/reprocess`).set(h.auth(token));
const userOf = (s) => ({ id: s.user.id, businessId: s.business.id });

describe('AI reading limits', () => {
  test('upload over the business limit: the file is kept, the reason is clear and manual entry works', async () => {
    setLimits(100, 1, 100);
    expect((await h.uploadInvoice(O.token)).status).toBe('review_required');
    const up = await h.uploadInvoice(O.token);
    expect(up.status).toBe('failed');
    expect(up.processingError).toBe('AI reading limit reached: 1 documents a day for your business. Try again tomorrow.');
    expect(h.aiClient.extract).toHaveBeenCalledTimes(1);
    expect((await request(app).get(`/api/invoices/${up.id}/document`).set(h.auth(O.token))).status).toBe(200);

    const saved = await request(app).put(`/api/invoices/${up.id}`).set(h.auth(O.token)).send({ data: h.sampleInvoice({ invoiceNumber: 'BY-HAND-1' }) });
    expect(saved.body).toMatchObject({ status: 'review_required', extraction: { method: 'manual' } });
    const verified = await request(app).post(`/api/invoices/${up.id}/verify`).set(h.auth(O.token)).send({ acknowledgeDuplicate: true });
    expect(verified.body.status).toBe('verified');
  });

  test('reprocess over the limit: 429 with a clear message, and the invoice is unchanged', async () => {
    setLimits(1, 100, 100);
    const up = await h.uploadInvoice(O.token);
    const res = await reprocess(up.id);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('AI_LIMIT_REACHED');
    expect(res.body.error.message).toMatch(/1 documents a minute per person.*type the details in by hand/);
    expect(h.aiClient.extract).toHaveBeenCalledTimes(1);
    expect(await get(up.id)).toMatchObject({ status: 'review_required', data: { invoiceNumber: 'ST/2026/001' } });
  });

  test('a refused reprocess (someone else\'s invoice) uses nothing', async () => {
    const up = await h.uploadInvoice(O.token);
    const other = await h.registerOwner();
    expect((await reprocess(up.id, other.token)).status).toBe(404);
    expect(await h.models.AiUsage.countDocuments({ _id: { $regex: `^user:${other.user.id}` } })).toBe(0);
  });

  test('users, businesses and the whole app are counted separately, and windows renew', async () => {
    const member = await h.addMember(O);
    const other = await h.registerOwner();
    const t = new Date('2026-12-28T06:00:00Z');
    const at = (s, minutes = 0) => aiLimits.reserve(userOf(s), new Date(t.getTime() + minutes * 60000));

    setLimits(1, 2, 3);
    expect(await at(O)).toBeNull();
    expect(await at(O)).toMatch(/a minute per person/);
    expect(await at(member)).toBeNull(); // a colleague has their own minute
    expect(await at(O, 1)).toMatch(/a day for your business/); // next minute, but the business has used 2
    expect(await at(other, 1)).toBeNull(); // third and last read for the app
    expect(await at(other, 2)).toMatch(/the app has used all its AI reading/);
    expect(await at(O, 24 * 60)).toBeNull(); // tomorrow
  });

  test('the day changes at midnight in India', async () => {
    setLimits(100, 1, 100);
    expect(await aiLimits.reserve(userOf(O), new Date('2026-12-28T18:29:00Z'))).toBeNull(); // 23:59 IST
    expect(await aiLimits.reserve(userOf(O), new Date('2026-12-28T18:31:00Z'))).toBeNull(); // 00:01 IST
    expect(await aiLimits.reserve(userOf(O), new Date('2026-12-28T18:33:00Z'))).toMatch(/a day/);
  });

  test('parallel requests cannot pass a limit, and refused ones do not use up the wider limits', async () => {
    setLimits(100, 100, 5);
    const now = new Date();
    const results = await Promise.all(Array.from({ length: 20 }, () => aiLimits.reserve(userOf(O), now)));
    expect(results.filter((r) => r === null)).toHaveLength(5);
    const counts = await h.models.AiUsage.find().lean();
    expect(counts.map((c) => c.count)).toEqual([5, 5, 5]);
    expect(counts.every((c) => c.expiresAt > now)).toBe(true); // MongoDB removes them later
  });

  test('0 turns AI reading off', async () => {
    setLimits(100, 100, 0);
    const up = await h.uploadInvoice(O.token);
    expect(up).toMatchObject({ status: 'failed', processingError: 'AI reading is turned off on this server.' });
    expect(h.aiClient.extract).not.toHaveBeenCalled();
  });

  test('if the counters cannot be read, nothing is uploaded or sent to the AI', async () => {
    const spy = spyOn(h.models.AiUsage, 'updateOne').mockRejectedValue(new Error('database down'));
    try {
      const res = await request(app).post('/api/invoices/upload').set(h.auth(O.token)).attach('file', h.uniquePdf(), { filename: 'a.pdf', contentType: 'application/pdf' });
      expect(res.status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(h.aiClient.extract).not.toHaveBeenCalled();
    expect(await h.models.Invoice.countDocuments()).toBe(0);
  });
});
