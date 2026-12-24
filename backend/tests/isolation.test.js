'use strict';
/**
 * Business isolation + role-based access control.
 * Business B must never read, modify, pay, verify, download or chat about Business A's data,
 * and every cross-business attempt must look exactly like "not found" (no existence leak).
 */
const h = require('./helpers');

const { app, request, expect, describe, test, before, after, beforeEach } = h;

before(h.startDb);
after(h.stopDb);

let A;
let B;
let invA;
beforeEach(async () => {
  await h.clearDb();
  h.resetAiMock();
  A = await h.registerOwner({ businessName: 'Alpha Traders' });
  B = await h.registerOwner({ businessName: 'Beta Stores' });
  invA = await h.createVerifiedInvoice(A.token);
});

describe('cross-business access is denied', () => {
  test('B cannot read, edit, verify, reject, reprocess, download or delete A\'s invoice', async () => {
    const id = invA.id;
    const calls = [
      request(app).get(`/api/invoices/${id}`),
      request(app).get(`/api/invoices/${id}/document`),
      request(app).put(`/api/invoices/${id}`).send({ notes: 'hijack' }),
      request(app).post(`/api/invoices/${id}/verify`).send({}),
      request(app).post(`/api/invoices/${id}/reject`).send({}),
      request(app).post(`/api/invoices/${id}/reprocess`),
      request(app).delete(`/api/invoices/${id}`),
    ];
    for (const c of calls) {
      const res = await c.set(h.auth(B.token));
      expect(res.status).toBe(404);
    }
    // A's invoice is untouched
    const still = await request(app).get(`/api/invoices/${id}`).set(h.auth(A.token));
    expect(still.status).toBe(200);
    expect(still.body.notes).toBeNull();
  });

  test('B cannot record a payment against A\'s invoice', async () => {
    const res = await request(app).post('/api/payments').set(h.auth(B.token)).send({ invoiceId: invA.id, amount: 100 });
    expect(res.status).toBe(404);
    const a = await request(app).get(`/api/invoices/${invA.id}`).set(h.auth(A.token));
    expect(a.body.amountPaid).toBe(0);
  });

  test('B cannot read A\'s payment or vendor', async () => {
    const pay = await request(app).post('/api/payments').set(h.auth(A.token)).send({ invoiceId: invA.id, amount: 5000 });
    expect(pay.status).toBe(201);
    expect((await request(app).get(`/api/payments/${pay.body.payment.id}`).set(h.auth(B.token))).status).toBe(404);
    expect((await request(app).delete(`/api/payments/${pay.body.payment.id}`).set(h.auth(B.token))).status).toBe(404);
    const vendorId = invA.vendorId;
    expect(vendorId).toBeTruthy();
    expect((await request(app).get(`/api/vendors/${vendorId}`).set(h.auth(B.token))).status).toBe(404);
    expect((await request(app).put(`/api/vendors/${vendorId}`).set(h.auth(B.token)).send({ name: 'x' })).status).toBe(404);
  });

  test('lists, analytics and notifications only contain the caller\'s own data', async () => {
    const [inv, vendors, pays, overview] = await Promise.all([
      request(app).get('/api/invoices').set(h.auth(B.token)),
      request(app).get('/api/vendors').set(h.auth(B.token)),
      request(app).get('/api/payments').set(h.auth(B.token)),
      request(app).get('/api/analytics/overview').set(h.auth(B.token)),
    ]);
    expect(inv.body.items).toHaveLength(0);
    expect(vendors.body.items).toHaveLength(0);
    expect(pays.body.items).toHaveLength(0);
    expect(overview.body.cards.totalInvoices).toBe(0);
    expect(overview.body.cards.totalInvoiced).toBe(0);
    const ownA = await request(app).get('/api/analytics/overview').set(h.auth(A.token));
    expect(ownA.body.cards.totalInvoiced).toBe(1180000);
  });

  test('a client-supplied businessId is ignored/rejected — identity comes from the session', async () => {
    const res = await request(app).get(`/api/invoices?businessId=${A.business.id}`).set(h.auth(B.token));
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(0);
    const put = await request(app).put('/api/business/profile').set(h.auth(B.token)).send({ businessId: A.business.id, name: 'Pwned' });
    expect(put.status).toBe(400); // strict schema rejects unknown keys
    const profileA = await request(app).get('/api/business/profile').set(h.auth(A.token));
    expect(profileA.body.name).toBe('Alpha Traders');
  });

  test('operator-injection payloads are rejected', async () => {
    // Express 5's simple query parser never builds nested objects: the bracket key is inert.
    const res = await request(app).get('/api/invoices?status[$ne]=rejected').set(h.auth(A.token));
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    // Repeated keys become arrays, which strict validation rejects.
    const arr = await request(app).get('/api/invoices?status=verified&status=failed').set(h.auth(A.token));
    expect(arr.status).toBe(400);
    const login = await request(app).post('/api/auth/login').send({ email: { $gt: '' }, password: { $gt: '' } });
    expect(login.status).toBe(400);
  });

  test('notifications, team, profile and Excel exports never include another business\'s data', async () => {
    const note = await h.models.Notification.create({ businessId: A.business.id, type: 'payment_overdue', title: 'A only', message: 'Secret to Alpha', dedupeKey: `iso:${Date.now()}` });
    const listB = await request(app).get('/api/notifications').set(h.auth(B.token));
    expect(listB.status).toBe(200);
    expect(listB.body.items).toHaveLength(0);
    expect(listB.body.unread).toBe(0);
    expect((await request(app).put(`/api/notifications/${note._id}/read`).set(h.auth(B.token))).status).toBe(404);
    expect((await request(app).put('/api/notifications/read-all').set(h.auth(B.token))).body.updated).toBe(0);
    const listA = await request(app).get('/api/notifications').set(h.auth(A.token));
    expect(listA.body.items.map((n) => n.title)).toContain('A only');
    expect(listA.body.items.find((n) => n.title === 'A only').read).toBe(false); // B's read-all touched nothing

    const team = await request(app).get('/api/business/team').set(h.auth(B.token));
    expect(team.body.items.map((u) => u.email)).toEqual([B.user.email]);
    const prof = await request(app).get('/api/business/profile').set(h.auth(B.token));
    expect(prof.body.name).toBe('Beta Stores');

    const xlsB = await request(app).get('/api/exports/invoices.xlsx').set(h.auth(B.token));
    expect(xlsB.status).toBe(200);
    expect(xlsB.headers['x-export-rows']).toBe('0');
    const xlsA = await request(app).get('/api/exports/invoices.xlsx').set(h.auth(A.token));
    expect(xlsA.headers['x-export-rows']).toBe('1');
  });

  test('B cannot open A\'s AI conversation', async () => {
    h.aiClient.plan.mockResolvedValue({ plan: { intent: 'outstanding' }, planner: 'rules' });
    const chat = await request(app).post('/api/ai/chat').set(h.auth(A.token)).send({ message: 'How much do I owe?' });
    expect(chat.status).toBe(200);
    const cid = chat.body.conversation.id;
    expect((await request(app).get(`/api/ai/conversations/${cid}`).set(h.auth(B.token))).status).toBe(404);
    const cont = await request(app).post('/api/ai/chat').set(h.auth(B.token)).send({ message: 'continue', conversationId: cid });
    expect(cont.status).toBe(404);
    expect((await request(app).get('/api/ai/conversations').set(h.auth(B.token))).body.items).toHaveLength(0);
  });
});

describe('role-based access control', () => {
  test('unauthenticated requests get 401 on every private route', async () => {
    for (const [method, url] of [['get', '/api/invoices'], ['get', '/api/analytics/overview'], ['post', '/api/payments'], ['get', '/api/business/profile'], ['post', '/api/ai/chat'], ['get', '/api/admin/users']]) {
      expect((await request(app)[method](url)).status).toBe(401);
    }
  });

  test('accountant can work with invoices and payments but cannot delete, manage team or change the business', async () => {
    const acc = await h.addMember(A, 'accountant');
    expect((await request(app).get('/api/invoices').set(h.auth(acc.token))).status).toBe(200);
    expect((await request(app).post('/api/payments').set(h.auth(acc.token)).send({ invoiceId: invA.id, amount: 100 })).status).toBe(201);
    expect((await request(app).delete(`/api/invoices/${invA.id}`).set(h.auth(acc.token))).status).toBe(403);
    expect((await request(app).post('/api/business/team').set(h.auth(acc.token)).send({ name: 'X', email: 'x@example.com', role: 'owner' })).status).toBe(403);
    expect((await request(app).put('/api/business/profile').set(h.auth(acc.token)).send({ name: 'New' })).status).toBe(403);
    expect((await request(app).delete('/api/business').set(h.auth(acc.token)).send({ password: 'x', confirm: 'DELETE' })).status).toBe(403);
  });

  test('deactivating a member immediately invalidates their session', async () => {
    const acc = await h.addMember(A, 'accountant');
    const res = await request(app).patch(`/api/business/team/${acc.user.id}`).set(h.auth(A.token)).send({ isActive: false });
    expect(res.status).toBe(200);
    expect((await request(app).get('/api/invoices').set(h.auth(acc.token))).status).toBe(401);
  });

  test('owner cannot manage another business\'s members', async () => {
    const accB = await h.addMember(B, 'accountant');
    const res = await request(app).patch(`/api/business/team/${accB.user.id}`).set(h.auth(A.token)).send({ isActive: false });
    expect(res.status).toBe(404);
  });

  test('the last owner cannot be demoted', async () => {
    const res = await request(app).patch(`/api/business/team/${A.user.id}`).set(h.auth(A.token)).send({ role: 'accountant' });
    expect(res.status).toBe(400);
  });

  test('business users cannot access admin routes; admins cannot access business data', async () => {
    expect((await request(app).get('/api/admin/users').set(h.auth(A.token))).status).toBe(403);
    const authService = require('../src/services/authService');
    await h.models.User.create({ name: 'Admin', email: 'admin@example.com', role: 'admin', passwordHash: await authService.hashPassword('AdminPass123') });
    const login = await request(app).post('/api/auth/login').send({ email: 'admin@example.com', password: 'AdminPass123' });
    const adminToken = login.body.token;
    expect((await request(app).get('/api/admin/users').set(h.auth(adminToken))).status).toBe(200);
    expect((await request(app).get('/api/admin/health').set(h.auth(adminToken))).status).toBe(200);
    expect((await request(app).get('/api/invoices').set(h.auth(adminToken))).status).toBe(403);
    expect((await request(app).get(`/api/invoices/${invA.id}`).set(h.auth(adminToken))).status).toBe(403);
    // Admin failure listing exposes metadata only — never amounts or line items.
    h.aiClient.extract.mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 502 }));
    await h.uploadInvoice(A.token);
    const fails = await request(app).get('/api/admin/failures').set(h.auth(adminToken));
    expect(fails.status).toBe(200);
    expect(fails.body.items).toHaveLength(1);
    expect(JSON.stringify(fails.body)).not.toMatch(/grandTotal|lineTotal|cgst|Steel rods/);
  });
});

describe('error responses do not leak internals', () => {
  test('unknown route and malformed id return clean JSON errors without stack traces in production format', async () => {
    const nf = await request(app).get('/api/nope').set(h.auth(A.token));
    expect(nf.status).toBe(404);
    expect(nf.body.error.code).toBe('NOT_FOUND');
    const bad = await request(app).get('/api/invoices/not-an-id').set(h.auth(A.token));
    expect(bad.status).toBe(400);
    const malformed = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    expect(malformed.status).toBe(400);
    expect(JSON.stringify(malformed.body)).not.toMatch(/node_modules/);
  });
});
