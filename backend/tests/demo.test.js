'use strict';
/** Shared demo accounts (@demo.invalid): what visitors with the public password can and cannot do. */
const h = require('./helpers');
const env = require('../src/config/env');
const { isDemoEmail } = require('../src/utils/demo');
const { blockDemo } = require('../src/middleware/demo');
const { seedDemo, ownerPasswordFor, DEMO } = require('../scripts/seedDemo');

const { app, request, expect, describe, test, before, after, beforeEach } = h;
const PW = 'Public123';
const OWNER_PW = 'Private456';
const KEYS = ['AI_READS_DEMO_PER_DAY', 'AI_CHATS_DEMO_PER_DAY'];
const original = KEYS.map((k) => env[k]);

describe('recognising demo accounts (no database)', () => {
  test('only the reserved domain counts', () => {
    expect(isDemoEmail('accountant@demo.invalid')).toBe(true);
    expect(isDemoEmail(' Owner@DEMO.invalid ')).toBe(true);
    for (const e of ['a@example.com', 'a@demo.invalid.example.com', 'a@notdemo.invalid', '', null, undefined]) expect(isDemoEmail(e)).toBe(false);
  });

  test('blockDemo refuses demo accounts and lets everyone else through', () => {
    const run = (email) => { let out; blockDemo({ user: { email } }, null, (e) => { out = e; }); return out; };
    expect(run('someone@example.com')).toBeUndefined();
    expect(run('accountant@demo.invalid')).toMatchObject({ status: 403, code: 'DEMO_ACCOUNT' });
  });

  test('on a remote database the demo owners never get the public password', () => {
    expect(ownerPasswordFor({ password: PW, allowRemote: false })).toBe(PW);
    expect(ownerPasswordFor({ password: PW, ownerPassword: OWNER_PW, allowRemote: true })).toBe(OWNER_PW);
    expect(() => ownerPasswordFor({ password: PW, ownerPassword: PW, allowRemote: true })).toThrow(/must differ/);
    const a = ownerPasswordFor({ password: PW, allowRemote: true });
    expect(a).not.toBe(PW);
    expect(a.length).toBeGreaterThan(40);
    expect(ownerPasswordFor({ password: PW, allowRemote: true })).not.toBe(a);
  });
});

describe('demo accounts on the API', () => {
  before(h.startDb);
  after(async () => {
    KEYS.forEach((k, i) => { env[k] = original[i]; });
    await h.stopDb();
  });

  let acc;
  let owner;
  const login = async (email, password) => (await request(app).post('/api/auth/login').send({ email, password })).body;
  const call = (method, path, token, body) => request(app)[method](`/api${path}`).set(h.auth(token)).send(body);
  const upload = (token) => request(app).post('/api/invoices/upload').set(h.auth(token)).attach('file', h.uniquePdf(), { filename: 'a.pdf', contentType: 'application/pdf' });

  beforeEach(async () => {
    await h.clearDb();
    h.resetAiMock();
    env.AI_READS_DEMO_PER_DAY = 2;
    env.AI_CHATS_DEMO_PER_DAY = 2;
    await seedDemo({ password: PW, ownerPassword: OWNER_PW });
    acc = await login(DEMO.accountant.email, PW);
    owner = await login(DEMO.owner.email, OWNER_PW);
  });

  test('the public password opens only the accountant account', async () => {
    expect(acc.user.role).toBe('accountant');
    for (const email of [DEMO.owner.email, DEMO.other.email]) {
      expect((await request(app).post('/api/auth/login').send({ email, password: PW })).status).toBe(401);
    }
  });

  test('password, profile, account, business settings and team cannot be changed, even by the demo owner', async () => {
    const id = acc.user.id;
    for (const { token, password } of [{ token: acc.token, password: PW }, { token: owner.token, password: OWNER_PW }]) {
      const attempts = [
        ['post', '/auth/change-password', { currentPassword: password, newPassword: 'Changed789' }],
        ['put', '/auth/profile', { name: 'Hacked' }],
        ['delete', '/auth/account', { password }],
        ['put', '/business/profile', { name: 'Hacked' }],
        ['delete', '/business', { password }],
        ['post', '/business/team', { name: 'X', email: 'x@example.com', role: 'owner' }],
        ['patch', `/business/team/${id}`, { role: 'owner' }],
        ['delete', `/business/team/${id}`, undefined],
      ];
      for (const [method, path, body] of attempts) {
        const res = await call(method, path, token, body);
        expect({ path, status: res.status, code: res.body.error?.code }).toEqual({ path, status: 403, code: 'DEMO_ACCOUNT' });
      }
    }
    expect((await login(DEMO.accountant.email, PW)).user.name).toBe(DEMO.accountant.name);
    expect(await h.models.User.countDocuments({ email: 'x@example.com' })).toBe(0);
    expect((await h.models.Business.findById(acc.business.id)).name).toBe('Kavya Kitchenware (Demo)');
  });

  test('the password cannot be reset through a link either', async () => {
    const reply = await request(app).post('/api/auth/forgot-password').send({ email: DEMO.accountant.email });
    expect(reply.status).toBe(200);
    // Even a valid token (the seed's invitation leaves one behind) is refused.
    const token = 'a'.repeat(64);
    const { sha256 } = require('../src/services/authService');
    await h.models.User.updateOne({ email: DEMO.accountant.email }, { passwordReset: { tokenHash: sha256(token), expiresAt: new Date(Date.now() + 60000) } });
    const res = await request(app).post('/api/auth/reset-password').send({ email: DEMO.accountant.email, token, password: 'Changed789' });
    expect(res.status).toBe(400);
    expect((await login(DEMO.accountant.email, PW)).token).toBeTruthy();
  });

  test('the demo accountant cannot delete invoices or payments', async () => {
    const inv = await h.models.Invoice.findOne({ businessId: acc.business.id });
    const pay = await h.models.Payment.findOne({ businessId: acc.business.id });
    expect((await call('delete', `/invoices/${inv._id}`, acc.token)).status).toBe(403);
    expect((await call('delete', `/payments/${pay._id}`, acc.token)).status).toBe(403);
  });

  test('one visitor signing out does not sign out the others; ordinary accounts still sign out everywhere', async () => {
    const second = await login(DEMO.accountant.email, PW);
    expect((await call('post', '/auth/logout', acc.token)).body).toEqual({ loggedOut: true });
    expect((await call('get', '/auth/me', second.token)).status).toBe(200);

    const real = await h.registerOwner();
    await call('post', '/auth/logout', real.token);
    expect((await call('get', '/auth/me', real.token)).status).toBe(401);
  });

  test('uploads: a small daily limit for all demo visitors; over it nothing is stored or read, and others are unaffected', async () => {
    expect((await upload(acc.token)).status).toBe(201);
    expect((await upload(owner.token)).status).toBe(201); // counted together
    const stored = await h.models.Invoice.countDocuments({ businessId: acc.business.id });
    const res = await upload(acc.token);
    expect(res.status).toBe(429);
    expect(res.body.error).toMatchObject({ code: 'AI_LIMIT_REACHED', message: expect.stringMatching(/2 documents a day for all demo visitors/) });
    expect(await h.models.Invoice.countDocuments({ businessId: acc.business.id })).toBe(stored);
    const review = await h.models.Invoice.findOne({ businessId: acc.business.id, status: 'review_required' });
    expect((await call('post', `/invoices/${review._id}/reprocess`, acc.token)).status).toBe(429);
    expect(h.aiClient.extract).toHaveBeenCalledTimes(2);

    const real = await h.registerOwner();
    expect((await upload(real.token)).status).toBe(201);
  });

  test('assistant questions have a daily limit for demo visitors only', async () => {
    const ask = (token) => call('post', '/ai/chat', token, { message: 'Which invoices are overdue?' });
    expect((await ask(acc.token)).status).toBe(200);
    expect((await ask(acc.token)).status).toBe(200);
    const res = await ask(acc.token);
    expect(res.status).toBe(429);
    expect(res.body.error.message).toMatch(/2 questions a day for all demo visitors/);
    expect(h.aiClient.plan).toHaveBeenCalledTimes(2);

    const real = await h.registerOwner();
    for (let i = 0; i < 3; i += 1) expect((await ask(real.token)).status).toBe(200);
  });

  test('seeding creates reminders only for the demo businesses', async () => {
    const real = await h.registerOwner();
    await h.createVerifiedInvoice(real.token); // overdue, and the business has a GSTIN
    await h.models.Notification.deleteMany({ businessId: real.business.id });
    await seedDemo({ password: PW, ownerPassword: OWNER_PW, reset: true });
    expect(await h.models.Notification.countDocuments({ businessId: real.business.id })).toBe(0);
    expect(await h.models.Notification.countDocuments({ businessId: { $ne: real.business.id } })).toBeGreaterThan(0);
  });
});
