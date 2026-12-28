'use strict';
const h = require('./helpers');
const emailService = require('../src/services/emailService');
const env = require('../src/config/env');

const { expect, describe, test, before, after, beforeEach, spyOn } = h;
const { app, request } = h;

before(h.startDb);
after(h.stopDb);
beforeEach(async () => {
  await h.clearDb();
  h.resetAiMock();
});

describe('registration', () => {
  test('creates a business and owner, returns a token, never returns the password hash', async () => {
    const res = await request(app).post('/api/auth/register').send({
      name: 'Asha', email: 'Asha@Example.com', password: 'Secur3pass', businessName: 'Asha Stores', gstin: h.GSTIN.buyerMH,
    });
    expect(res.status).toBe(201);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({ email: 'asha@example.com', role: 'owner' });
    expect(res.body.business).toMatchObject({ name: 'Asha Stores', gstin: h.GSTIN.buyerMH });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
    const stored = await h.models.User.findOne({ email: 'asha@example.com' }).select('+passwordHash');
    expect(stored.passwordHash).toMatch(/^\$2[aby]\$/); // bcrypt hash, not plaintext
  });

  test('rejects duplicate email', async () => {
    const o = await h.registerOwner();
    const res = await request(app).post('/api/auth/register').send({ name: 'X', email: o.email, password: 'Secur3pass', businessName: 'Other' });
    expect(res.status).toBe(409);
  });

  for (const [override, path] of [
    [{ password: 'short1' }, 'body.password'],
    [{ password: 'nodigitshere' }, 'body.password'],
    [{ email: 'not-an-email' }, 'body.email'],
    [{ gstin: '27AAPFU0939F1ZX' }, 'body.gstin'], // bad checksum
    [{ businessName: '' }, 'body.businessName'],
  ]) {
    test(`validates input ${JSON.stringify(override)}`, async () => {
      const res = await request(app).post('/api/auth/register').send({ name: 'A', email: 'a@example.com', password: 'Secur3pass', businessName: 'Biz', ...override });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details.map((d) => d.path)).toContain(path);
    });
  }

  test('rejects unknown fields such as a client-supplied role or businessId', async () => {
    const res = await request(app).post('/api/auth/register').send({ name: 'A', email: 'a@example.com', password: 'Secur3pass', businessName: 'Biz', role: 'admin' });
    expect(res.status).toBe(400);
  });
});

describe('login / session', () => {
  test('logs in with correct credentials and rejects wrong ones with the same message', async () => {
    const o = await h.registerOwner();
    const ok = await request(app).post('/api/auth/login').send({ email: o.email, password: o.password });
    expect(ok.status).toBe(200);
    const wrongPw = await request(app).post('/api/auth/login').send({ email: o.email, password: 'Wrong1234' });
    const noUser = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'Wrong1234' });
    expect(wrongPw.status).toBe(401);
    expect(noUser.status).toBe(401);
    expect(wrongPw.body.error.message).toBe(noUser.body.error.message); // no account enumeration
  });

  test('GET /auth/me requires a valid token', async () => {
    const o = await h.registerOwner();
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set(h.auth('garbage'))).status).toBe(401);
    const me = await request(app).get('/api/auth/me').set(h.auth(o.token));
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(o.email);
  });

  test('logout revokes the token server-side', async () => {
    const o = await h.registerOwner();
    expect((await request(app).post('/api/auth/logout').set(h.auth(o.token))).status).toBe(200);
    expect((await request(app).get('/api/auth/me').set(h.auth(o.token))).status).toBe(401);
  });

  test('a forged token signed with another secret is rejected', async () => {
    const jwt = require('jsonwebtoken');
    const o = await h.registerOwner();
    const forged = jwt.sign({ sub: o.user.id, tv: 0 }, 'attacker-secret');
    expect((await request(app).get('/api/auth/me').set(h.auth(forged))).status).toBe(401);
  });
});

describe('password reset & change', () => {
  test('full reset flow: request -> email link -> reset -> old sessions revoked', async () => {
    const o = await h.registerOwner();
    const spy = spyOn(emailService, 'send').mockResolvedValue({ delivered: true });
    const forgot = await request(app).post('/api/auth/forgot-password').send({ email: o.email });
    expect(forgot.status).toBe(200);
    const link = spy.mock.calls[0][0].text.match(/https?:\/\/\S+/)[0];
    const token = new URL(link).searchParams.get('token');
    // Contract with the frontend page frontend/src/pages/auth/ResetPasswordPage.jsx (route /reset-password).
    expect(new URL(link).pathname).toBe('/reset-password');
    expect(new URL(link).searchParams.get('email')).toBe(o.email);
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    spy.mockRestore();

    const bad = await request(app).post('/api/auth/reset-password').send({ email: o.email, token: 'a'.repeat(64), password: 'NewPassw0rd' });
    expect(bad.status).toBe(400);
    const reset = await request(app).post('/api/auth/reset-password').send({ email: o.email, token, password: 'NewPassw0rd' });
    expect(reset.status).toBe(200);
    expect((await request(app).get('/api/auth/me').set(h.auth(o.token))).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email: o.email, password: 'NewPassw0rd' })).status).toBe(200);
    // token is single-use
    const reuse = await request(app).post('/api/auth/reset-password').send({ email: o.email, token, password: 'Another1pass' });
    expect(reuse.status).toBe(400);
  });

  test('forgot-password does not reveal whether an account exists, with or without email, even when sending fails', async () => {
    const o = await h.registerOwner();
    const ask = async (email) => {
      const res = await request(app).post('/api/auth/forgot-password').send({ email });
      return { status: res.status, body: res.body };
    };
    const notConfigured = { status: 200, body: { sent: false, reason: 'EMAIL_NOT_CONFIGURED' } };
    expect(await ask(o.email)).toEqual(notConfigured);
    expect(await ask('ghost@example.com')).toEqual(notConfigured);

    env.emailConfigured = true;
    const spy = spyOn(emailService, 'send').mockRejectedValue(new Error('connect ETIMEDOUT'));
    try {
      expect(await ask(o.email)).toEqual({ status: 200, body: { sent: true } });
      expect(await ask('ghost@example.com')).toEqual({ status: 200, body: { sent: true } });
      expect(spy).toHaveBeenCalledTimes(1);
      // A mail server that never answers must not make real accounts slower to reply.
      spy.mockReturnValue(new Promise(() => {}));
      expect((await ask(o.email)).status).toBe(200);
    } finally {
      spy.mockRestore();
      env.emailConfigured = false;
    }
  });

  test('change password requires the current password', async () => {
    const o = await h.registerOwner();
    const wrong = await request(app).post('/api/auth/change-password').set(h.auth(o.token)).send({ currentPassword: 'nope', newPassword: 'Brandnew1' });
    expect(wrong.status).toBe(400);
    const ok = await request(app).post('/api/auth/change-password').set(h.auth(o.token)).send({ currentPassword: o.password, newPassword: 'Brandnew1' });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toEqual(expect.any(String));
  });
});
