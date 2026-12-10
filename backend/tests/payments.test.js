'use strict';
const h = require('./helpers');

const { app, request, expect, describe, test, before, after, beforeEach } = h;

before(h.startDb);
after(h.stopDb);

let O;
let inv;
beforeEach(async () => {
  await h.clearDb();
  h.resetAiMock();
  O = await h.registerOwner();
  inv = await h.createVerifiedInvoice(O.token); // grand total ₹11,800.00 = 1,180,000 paise
});

const pay = (amount, extra = {}) => request(app).post('/api/payments').set(h.auth(O.token)).send({ invoiceId: inv.id, amount, paidOn: '2026-11-15', method: 'upi', ...extra });
const getInv = async () => (await request(app).get(`/api/invoices/${inv.id}`).set(h.auth(O.token))).body;

describe('payment recording', () => {
  test('partial then full payment updates balance and status exactly (integer paise)', async () => {
    const p1 = await pay(500050); // ₹5,000.50
    expect(p1.status).toBe(201);
    expect(p1.body.invoice).toEqual({ id: inv.id, amountPaid: 500050, balance: 679950, paymentStatus: 'partially_paid' });
    const p2 = await pay(679950);
    expect(p2.body.invoice).toMatchObject({ amountPaid: 1180000, balance: 0, paymentStatus: 'paid' });
    const detail = await getInv();
    expect(detail.payments).toHaveLength(2);
    expect(detail.paymentStatus).toBe('paid');
  });

  test('over-payment is rejected with the outstanding balance', async () => {
    await pay(1000000);
    const res = await pay(180001);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('OVERPAYMENT');
    expect(res.body.error.message).toContain('₹1,800.00');
    expect((await getInv()).amountPaid).toBe(1000000);
  });

  test('concurrent payments can never over-pay an invoice', async () => {
    // 10 simultaneous ₹2,000 payments against an ₹11,800 invoice: at most 5 may succeed.
    const results = await Promise.all(Array.from({ length: 10 }, () => pay(200000)));
    const ok = results.filter((r) => r.status === 201).length;
    expect(ok).toBe(5);
    const d = await getInv();
    expect(d.amountPaid).toBe(1000000);
    expect(d.balance).toBe(180000);
    expect(await h.models.Payment.countDocuments({ invoiceId: inv.id })).toBe(5);
  });

  test('amount must be positive integer paise', async () => {
    expect((await pay(0)).status).toBe(400);
    expect((await pay(-100)).status).toBe(400);
    expect((await pay(10.5)).status).toBe(400);
    expect((await pay('100')).status).toBe(400);
  });

  test('payments only against verified invoices', async () => {
    const pending = await h.uploadInvoice(O.token, { invoice: h.sampleInvoice({ invoiceNumber: 'P-9' }) });
    const res = await request(app).post('/api/payments').set(h.auth(O.token)).send({ invoiceId: pending.id, amount: 100 });
    expect(res.status).toBe(400);
  });

  test('deleting a payment (owner) restores the balance and status', async () => {
    const p = await pay(1180000);
    expect(p.body.invoice.paymentStatus).toBe('paid');
    const del = await request(app).delete(`/api/payments/${p.body.payment.id}`).set(h.auth(O.token));
    expect(del.status).toBe(200);
    const d = await getInv();
    expect(d).toMatchObject({ amountPaid: 0, balance: 1180000, paymentStatus: 'overdue' }); // due 2026-12-01 has passed
  });

  test('payment history lists payments with totals and filters', async () => {
    await pay(100000, { paidOn: '2026-11-01', method: 'cash' });
    await pay(200000, { paidOn: '2026-11-20', method: 'upi' });
    const all = await request(app).get('/api/payments').set(h.auth(O.token));
    expect(all.body.totalAmount).toBe(300000);
    expect(all.body.items[0]).toMatchObject({ amount: 200000, invoiceNumber: 'ST/2026/001', vendorName: 'Sharma Traders' });
    const cash = await request(app).get('/api/payments?method=cash').set(h.auth(O.token));
    expect(cash.body.items).toHaveLength(1);
    const ranged = await request(app).get('/api/payments?dateFrom=2026-11-10').set(h.auth(O.token));
    expect(ranged.body.totalAmount).toBe(200000);
  });
});

describe('overdue detection and analytics', () => {
  test('dashboard totals come from the database and reconcile', async () => {
    await h.createVerifiedInvoice(O.token, h.sampleInvoice({ invoiceNumber: 'FUT-1', grandTotal: 300000, cgst: 22881, sgst: 22881, taxableValue: 254238, dueDate: '2099-01-01', invoiceDate: '2026-11-25' }));
    await pay(180000);
    const ov = (await request(app).get('/api/analytics/overview').set(h.auth(O.token))).body;
    expect(ov.cards).toMatchObject({
      totalInvoices: 2,
      totalInvoiced: 1480000,
      totalPaid: 180000,
      totalOutstanding: 1300000,
      totalOverdue: 1000000, // ST/2026/001 due 2026-12-01 is past due, balance 1,000,000
      overdueCount: 1,
    });
    expect(ov.cards.totalOutstanding).toBe(ov.cards.totalInvoiced - ov.cards.totalPaid);
    expect(ov.gst).toMatchObject({ cgst: 112881, sgst: 112881, igst: 0, totalTax: 225762 });
    expect(ov.paymentStatus.find((s) => s.status === 'overdue').count).toBe(1);
    expect(ov.overdueInvoices.map((i) => i.invoiceNumber)).toEqual(['ST/2026/001']);
    expect(ov.topVendors[0]).toMatchObject({ vendorName: 'Sharma Traders', invoiced: 1480000 });

    const monthly = (await request(app).get('/api/analytics/monthly?months=3').set(h.auth(O.token))).body.items;
    expect(monthly).toHaveLength(3);
    const nov = monthly.find((m) => m.month === '2026-11');
    expect(nov).toMatchObject({ invoiced: 1480000, invoiceCount: 2, paid: 180000 });
  });
});
