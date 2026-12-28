'use strict';
/** Demo seed (scripts/seedDemo.js): fictional data, refuses real targets, isolated, re-runnable. */
const h = require('./helpers');
const { seedDemo, checkTarget, checkPassword, DEMO } = require('../scripts/seedDemo');

const { app, request, expect, describe, test, before, after, beforeEach } = h;
const PW = 'Demo12345';

before(h.startDb);
after(h.stopDb);
beforeEach(async () => {
  await h.clearDb();
  h.resetAiMock();
});

async function login(email) {
  const res = await request(app).post('/api/auth/login').send({ email, password: PW });
  expect(res.status).toBe(200);
  return res.body.token;
}

describe('demo seed', () => {
  test('refuses production, remote databases and cloud storage unless explicitly allowed', () => {
    const ok = { nodeEnv: 'development', mongoUri: 'mongodb://127.0.0.1:27017/ai_invoice', storageDriver: 'local' };
    expect(checkTarget(ok)).toEqual([]);
    expect(checkTarget({ ...ok, mongoUri: 'mongodb://localhost/ai_invoice' })).toEqual([]);
    expect(checkTarget({ ...ok, nodeEnv: 'production' })).toHaveLength(1);
    expect(checkTarget({ ...ok, nodeEnv: 'production' }, { allowRemote: true })).toHaveLength(1); // never in production
    expect(checkTarget({ ...ok, mongoUri: 'mongodb+srv://u:p@cluster0.example.mongodb.net/db' })[0]).toMatch(/not this machine/);
    expect(checkTarget({ ...ok, mongoUri: 'mongodb://u:p@db.example.com:27017/db' })[0]).toMatch(/db\.example\.com/);
    expect(checkTarget({ ...ok, mongoUri: 'mongodb://db.example.com/db' }, { allowRemote: true })).toEqual([]);
    expect(checkTarget({ ...ok, storageDriver: 'cloudinary' })[0]).toMatch(/uploaded/);
    expect(checkTarget({ ...ok, mongoUri: undefined })[0]).toMatch(/not set/);
    expect(checkPassword(undefined)).toMatch(/DEMO_PASSWORD/);
    expect(checkPassword('short1')).toMatch(/8 characters/);
    expect(checkPassword(PW)).toBeNull();
  });

  test('creates fictional businesses whose data is computed by the real services and kept separate', async () => {
    const summary = await seedDemo({ password: PW });
    expect(summary.businesses.map((b) => b.name)).toEqual(['Kavya Kitchenware (Demo)', 'Rohan Electricals (Demo)']);
    expect(summary.logins.every((e) => e.endsWith('@demo.invalid'))).toBe(true);
    expect(JSON.stringify(summary)).not.toContain(PW);

    const owner = await login(DEMO.owner.email);
    const ov = (await request(app).get('/api/analytics/overview').set(h.auth(owner))).body;
    expect(ov.cards.totalInvoices).toBe(8); // verified only
    expect(ov.cards.pendingReview).toBe(2);
    expect(ov.cards.overdueCount).toBeGreaterThanOrEqual(2);
    expect(ov.cards.totalPaid).toBeGreaterThan(0);
    expect(ov.cards.totalOutstanding).toBeGreaterThan(0);
    expect(ov.gst.igst).toBeGreaterThan(0);
    expect(ov.gst.cgst).toBeGreaterThan(0);
    expect(ov.gst.cess).toBeGreaterThan(0);

    const list = (await request(app).get('/api/invoices?limit=100').set(h.auth(owner))).body;
    expect(list.items).toHaveLength(11);
    expect(new Set(list.items.map((i) => i.paymentStatus))).toEqual(new Set(['paid', 'partially_paid', 'unpaid', 'overdue', null]));
    expect(list.items.every((i) => i.vendorName && !/Sharma|Tata|Reliance/i.test(i.vendorName))).toBe(true);
    const vendors = (await request(app).get('/api/vendors').set(h.auth(owner))).body;
    expect(vendors.items).toHaveLength(5);

    // The document is a real, viewable PDF.
    const doc = await request(app).get(`/api/invoices/${list.items[0].id}/document`).set(h.auth(owner)).buffer(true);
    expect(doc.status).toBe(200);
    expect(doc.body.subarray(0, 5).toString()).toBe('%PDF-');

    // The accountant works in business 1; business 2 sees only its own 2 invoices and 1 vendor.
    const accountant = await login(DEMO.accountant.email);
    expect((await request(app).get('/api/invoices').set(h.auth(accountant))).body.pagination.total).toBe(11);
    const other = await login(DEMO.other.email);
    expect((await request(app).get('/api/invoices').set(h.auth(other))).body.pagination.total).toBe(2);
    expect((await request(app).get('/api/vendors').set(h.auth(other))).body.items).toHaveLength(1);
    expect((await request(app).get(`/api/invoices/${list.items[0].id}`).set(h.auth(other))).status).toBe(404);
    expect(summary.notifications).toBeGreaterThan(0);
  });

  test('every demo invoice gets a real GST validation result, not "could not run"', async () => {
    h.aiClient.validate.mockResolvedValue({ status: 'warnings', issues: [{ code: 'DEMO_CHECK', severity: 'warning', message: 'checked', field: null }] });
    const summary = await seedDemo({ password: PW });
    expect(h.aiClient.validate).toHaveBeenCalledTimes(13);
    // Same call as a real upload: canonical invoice data plus the buyer's own GSTIN as context.
    const [invoice, context] = h.aiClient.validate.mock.calls[0];
    expect(invoice).toMatchObject({ invoiceNumber: 'FPS/D/101', vendor: { gstin: '27FICTA0001A1ZA' }, placeOfSupply: 'Maharashtra (27)' });
    expect(context.businessGstin).toBe('27BUYRG0007G1ZK');
    expect(summary.validation).toEqual({ warnings: 13 });

    const { Invoice } = h.models;
    const all = await Invoice.find({}).lean();
    expect(all).toHaveLength(13);
    expect(all.every((i) => i.validation.status === 'warnings' && i.validation.issues[0].code === 'DEMO_CHECK' && i.validation.checkedAt)).toBe(true);

    // The review screen therefore shows the check's result, not "GST validation could not run".
    const owner = await login(DEMO.owner.email);
    const review = (await request(app).get('/api/invoices?status=review_required').set(h.auth(owner))).body.items[0];
    const detail = (await request(app).get(`/api/invoices/${review.id}`).set(h.auth(owner))).body;
    expect(detail.validation.status).toBe('warnings');
  });

  test('if the AI service is down, the seed still works and reports how many invoices could not be checked', async () => {
    h.aiClient.validate.mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED'), { status: 503 }));
    const summary = await seedDemo({ password: PW });
    expect(summary.validation).toEqual({ unavailable: 13 });
    expect(summary.businesses.every((b) => b.verified > 0)).toBe(true);
  });

  test('re-running needs --reset, which replaces only the demo data', async () => {
    const real = await h.registerOwner({ businessName: 'Someone Real Ltd' });
    await h.createVerifiedInvoice(real.token);
    await seedDemo({ password: PW });
    await expect(seedDemo({ password: PW })).rejects.toThrow(/--reset/);
    await seedDemo({ password: PW, reset: true });

    const { Business, User, Invoice } = h.models;
    expect(await Business.countDocuments({ name: 'Kavya Kitchenware (Demo)' })).toBe(1);
    expect(await User.countDocuments({ email: DEMO.owner.email })).toBe(1);
    // The non-demo business is untouched.
    expect(await Business.countDocuments({ name: 'Someone Real Ltd' })).toBe(1);
    expect(await Invoice.countDocuments({ businessId: real.business.id })).toBe(1);
  });
});
