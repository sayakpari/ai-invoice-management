'use strict';
/**
 * GST dashboard data, filing reminders and Excel exports (Phase 4).
 * Exports are unzipped (fflate) and their sheet XML inspected, so the tests check real file contents.
 */
const h = require('./helpers');
const { unzipSync, strFromU8 } = require('fflate');
const gstFiling = require('../src/services/gstFilingService');
const reminderJob = require('../src/jobs/reminderJob');
const analytics = require('../src/services/analyticsService');
const { safeText } = require('../src/utils/spreadsheet');
const { todayIST, toDateOnlyString } = require('../src/utils/dates');

const { app, request, expect, describe, test, before, after, beforeEach } = h;

before(h.startDb);
after(h.stopDb);

let O;
beforeEach(async () => {
  await h.clearDb();
  h.resetAiMock();
  O = await h.registerOwner();
});

// Dates relative to "today" so the tests keep working in any month.
const today = todayIST();
const monthDay = (monthsAgo, day = 5) => toDateOnlyString(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - monthsAgo, day)));
const monthKey = (monthsAgo) => monthDay(monthsAgo).slice(0, 7);

const intraState = (overrides = {}) => h.sampleInvoice({ invoiceDate: monthDay(0, 1), dueDate: null, ...overrides }); // CGST 900 + SGST 900
const interState = (overrides = {}) => h.sampleInvoice({
  vendor: { name: 'Kaveri Foods', gstin: h.GSTIN.vendorKA, address: 'Bengaluru' },
  invoiceNumber: 'KF/77', invoiceDate: monthDay(1), dueDate: null, placeOfSupply: 'Maharashtra (27)',
  cgst: null, sgst: null, igst: 180000, grandTotal: 1180000,
  items: [{ description: 'Rice', hsnSac: '1006', quantity: 10, unit: 'bag', unitPrice: 100000, taxRate: 18, taxableValue: 1000000, lineTotal: 1180000 }],
  ...overrides,
});

/** Read every sheet's XML text from an .xlsx buffer. */
function xlsxText(buffer) {
  const files = unzipSync(new Uint8Array(buffer));
  return Object.entries(files).filter(([name]) => name.startsWith('xl/')).map(([, data]) => strFromU8(data)).join('\n');
}
const binary = (req) => req.buffer(true).parse((res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});

describe('monthly GST split', () => {
  test('CGST, SGST and IGST are returned separately for each month (verified invoices only)', async () => {
    await h.createVerifiedInvoice(O.token, intraState());
    await h.createVerifiedInvoice(O.token, interState());
    await h.uploadInvoice(O.token, { invoice: intraState({ invoiceNumber: 'NOT-VERIFIED', cgst: 5000000, sgst: 5000000 }) });

    const res = await request(app).get('/api/analytics/monthly?months=3').set(h.auth(O.token));
    expect(res.status).toBe(200);
    const byMonth = Object.fromEntries(res.body.items.map((m) => [m.month, m]));
    expect(res.body.items).toHaveLength(3);
    expect(byMonth[monthKey(0)]).toMatchObject({ cgst: 90000, sgst: 90000, igst: 0, cess: 0, gst: 180000, taxableValue: 1000000, invoiceCount: 1 });
    expect(byMonth[monthKey(1)]).toMatchObject({ cgst: 0, sgst: 0, igst: 180000, gst: 180000, invoiceCount: 1 });
    expect(byMonth[monthKey(2)]).toMatchObject({ cgst: 0, sgst: 0, igst: 0, invoiceCount: 0 });
  });

  test('another business\'s invoices never appear in my monthly figures', async () => {
    const other = await h.registerOwner();
    await h.createVerifiedInvoice(other.token, intraState());
    const res = await request(app).get('/api/analytics/monthly?months=2').set(h.auth(O.token));
    expect(res.body.items.every((m) => m.cgst === 0 && m.invoiceCount === 0)).toBe(true);
  });
});

describe('GST filing reminders', () => {
  const at = (iso) => new Date(`${iso}T00:00:00Z`);

  test('default due days: GSTR-3B on the 20th and GSTR-1 on the 11th, for the previous tax month', () => {
    const items = gstFiling.upcoming(gstFiling.settingsFor({}), at('2026-12-15'));
    expect(items.map((i) => [i.code, i.dueDate, i.period, i.daysLeft])).toEqual([
      ['GSTR-3B', '2026-12-20', '2026-11', 5],
      ['GSTR-1', '2027-01-11', '2026-12', 27],
    ]);
    expect(items.every((i) => i.confirmOnPortal)).toBe(true);
    expect(gstFiling.DISCLAIMER).toMatch(/Confirm on the GST portal/);
  });

  test('configurable days; a day past the month end moves to the last day; disabled means none', () => {
    const settings = gstFiling.settingsFor({ settings: { gstFiling: { remindDaysBefore: 5, returns: [{ code: 'CMP-08', label: 'CMP-08', dayOfMonth: 31, enabled: true }] } } });
    const [item] = gstFiling.upcoming(settings, at('2027-02-10'));
    expect(item).toMatchObject({ code: 'CMP-08', dueDate: '2027-02-28', remind: false });
    expect(gstFiling.upcoming({ ...settings, enabled: false }, at('2027-02-10'))).toEqual([]);
  });

  test('settings are saved through the business profile and validated', async () => {
    const put = await request(app).put('/api/business/profile').set(h.auth(O.token)).send({
      settings: { gstFiling: { remindDaysBefore: 7, returns: [{ code: 'GSTR-3B', label: 'GSTR-3B (QRMP)', dayOfMonth: 22 }] } },
    });
    expect(put.status).toBe(200);
    expect(put.body.settings.gstFiling).toMatchObject({ enabled: true, remindDaysBefore: 7, usingDefaults: false, returns: [{ code: 'GSTR-3B', dayOfMonth: 22, enabled: true }] });

    const filing = await request(app).get('/api/analytics/gst-filing').set(h.auth(O.token));
    expect(filing.status).toBe(200);
    expect(filing.body.items.map((i) => i.code)).toEqual(['GSTR-3B']);
    expect(filing.body.disclaimer).toMatch(/Confirm on the GST portal/);
    expect(filing.body.businessHasGstin).toBe(true);

    const bad = await request(app).put('/api/business/profile').set(h.auth(O.token)).send({ settings: { gstFiling: { returns: [{ code: 'X', dayOfMonth: 40 }] } } });
    expect(bad.status).toBe(400);

    const reset = await request(app).put('/api/business/profile').set(h.auth(O.token)).send({ settings: { gstFiling: { returns: [] } } });
    expect(reset.body.settings.gstFiling.usingDefaults).toBe(true);
  });

  test('the daily job creates one in-app reminder per return and period, only for businesses with a GSTIN', async () => {
    const noGstin = await h.registerOwner({ gstin: undefined });
    const off = await h.registerOwner();
    await request(app).put('/api/business/profile').set(h.auth(off.token)).send({ settings: { gstFiling: { enabled: false } } });

    const now = new Date('2026-12-18T04:00:00Z'); // GSTR-3B due 20/12 is 2 days away (default: remind 3 days before)
    const first = await reminderJob.createGstFilingReminders(now);
    const again = await reminderJob.createGstFilingReminders(now);
    expect(again.created).toBe(0);

    const mine = await h.models.Notification.find({ businessId: O.business.id, type: 'gst_filing_due' }).lean();
    expect(mine).toHaveLength(1);
    expect(mine[0].title).toBe('GSTR-3B due in 2 days (20/12/2026)');
    expect(mine[0].message).toMatch(/Confirm on the GST portal/);
    expect(await h.models.Notification.countDocuments({ businessId: { $in: [noGstin.business.id, off.business.id] }, type: 'gst_filing_due' })).toBe(0);
    expect(first.created).toBeGreaterThanOrEqual(1);

    const list = await request(app).get('/api/notifications').set(h.auth(O.token));
    expect(list.body.items.some((n) => n.type === 'gst_filing_due')).toBe(true);
  });

  test('the dashboard overview includes the filing reminders', async () => {
    const res = await request(app).get('/api/analytics/overview').set(h.auth(O.token));
    expect(res.status).toBe(200);
    expect(res.body.gstFiling.items.length).toBe(2);
    expect(res.body.gstFiling.disclaimer).toMatch(/GST portal/);
  });
});

describe('Excel exports', () => {
  test('invoice export: a real .xlsx with the current filters, Indian formats, and only my invoices', async () => {
    await h.createVerifiedInvoice(O.token, intraState({ invoiceNumber: 'MINE-VERIFIED' }));
    await h.uploadInvoice(O.token, { invoice: intraState({ invoiceNumber: 'MINE-REVIEW' }) });
    const other = await h.registerOwner();
    await h.createVerifiedInvoice(other.token, intraState({ invoiceNumber: 'THEIRS-1' }));

    const all = await binary(request(app).get('/api/exports/invoices.xlsx').set(h.auth(O.token)));
    expect(all.status).toBe(200);
    expect(all.headers['content-type']).toMatch(/spreadsheetml/);
    expect(all.headers['content-disposition']).toMatch(/attachment; filename="invoices-\d{4}-\d{2}-\d{2}\.xlsx"/);
    expect(all.body.subarray(0, 2).toString()).toBe('PK'); // zip container
    const text = xlsxText(all.body);
    expect(text).toMatch(/MINE-VERIFIED/);
    expect(text).toMatch(/MINE-REVIEW/);
    expect(text).not.toMatch(/THEIRS-1/);
    expect(text).toMatch(/dd\/mm\/yyyy/);
    expect(text).toMatch(/₹/);
    expect(all.headers['x-export-rows']).toBe('2');

    const verifiedOnly = await binary(request(app).get('/api/exports/invoices.xlsx?status=verified').set(h.auth(O.token)));
    expect(verifiedOnly.headers['x-export-rows']).toBe('1');
    expect(xlsxText(verifiedOnly.body)).not.toMatch(/MINE-REVIEW/);
  });

  test('formula injection: text that starts with = + - @ is exported as plain text', async () => {
    await h.createVerifiedInvoice(O.token, intraState({
      invoiceNumber: '=HYPERLINK("http://evil.example","x")',
      vendor: { name: '@SUM(1+1)', gstin: h.GSTIN.vendorMH, address: '+91 Pune' },
    }));
    const res = await binary(request(app).get('/api/exports/invoices.xlsx').set(h.auth(O.token)));
    const text = xlsxText(res.body);
    expect(text).toMatch(/'=HYPERLINK/);
    expect(text).toMatch(/'@SUM\(1\+1\)/);
    expect(text).not.toMatch(/<f>/); // no formula cells at all
  });

  test('GST summary export: one row per month with the CGST/SGST/IGST split, plus totals', async () => {
    await h.createVerifiedInvoice(O.token, intraState());
    await h.createVerifiedInvoice(O.token, interState());
    const res = await binary(request(app).get('/api/exports/gst-summary.xlsx?months=3').set(h.auth(O.token)));
    expect(res.status).toBe(200);
    expect(res.headers['x-export-rows']).toBe('3');
    const text = xlsxText(res.body);
    expect(text).toMatch(/GST by month/);
    expect(text).toMatch(/Verified invoices/);
    expect(text).toMatch(/Total GST/);
    expect(text).toMatch(/<v>900<\/v>/); // CGST ₹900 for the intra-state invoice
    expect(text).toMatch(/<v>1800<\/v>/); // IGST ₹1,800 for the inter-state one
    expect(text).toMatch(/Confirm on the GST portal/);
  });

  test('exports require sign-in, validate filters and respect roles', async () => {
    expect((await request(app).get('/api/exports/invoices.xlsx')).status).toBe(401);
    expect((await request(app).get('/api/exports/invoices.xlsx?status=bogus').set(h.auth(O.token))).status).toBe(400);
    expect((await request(app).get('/api/exports/gst-summary.xlsx?months=99').set(h.auth(O.token))).status).toBe(400);
    const accountant = await h.addMember(O, 'accountant');
    expect((await request(app).get('/api/exports/gst-summary.xlsx').set(h.auth(accountant.token))).status).toBe(200);
  });
});

describe('spreadsheet safety (unit)', () => {
  test('safeText', () => {
    for (const v of ['=1+1', '+1', '-1', '@x', '\t=1', '\r=1', '＝1']) expect(safeText(v).startsWith("'")).toBe(true);
    expect(safeText('INV-001')).toBe('INV-001');
    expect(safeText('Sharma = Traders')).toBe('Sharma = Traders');
    expect(safeText(null)).toBeNull();
    expect(safeText('a\u0001b')).toBe('ab');
  });

  test('monthly() keeps the old combined gst field', async () => {
    const rows = await analytics.monthly(O.business.id, { months: 1 });
    expect(Object.keys(rows[0])).toEqual(expect.arrayContaining(['gst', 'cgst', 'sgst', 'igst', 'cess', 'taxableValue']));
  });
});
