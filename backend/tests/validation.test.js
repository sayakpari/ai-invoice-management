'use strict';
/**
 * Request validation through the real Express app. Needs NO database: login is a stubbed user lookup
 * and every request here must be refused before any query runs.
 */
const h = require('./helpers');
const mongoose = require('mongoose');
const { User } = require('../src/models');
const { signToken } = require('../src/middleware/auth');
const { isValidGstin, gstinProblem, checksumChar } = require('../src/utils/gstin');
const { isRealDate } = require('../src/utils/dates');
const { invoice, payment } = require('../src/validators/schemas');
const { states } = require('../src/data/gst-state-codes.json');

const { app, auth, request, spyOn, expect, describe, test, before, after } = h;
const id = () => new mongoose.Types.ObjectId();
const gstinWithState = (code) => {
  const first14 = `${code}AAPFU0939F1Z`;
  return first14 + checksumChar(first14);
};

let token;
let findById;
let realFetch;
before(() => {
  const user = { _id: id(), role: 'owner', businessId: id(), isActive: true, tokenVersion: 0, email: 'o@example.com', name: 'Owner' };
  findById = spyOn(User, 'findById').mockImplementation(async () => user);
  token = signToken(user);
  realFetch = global.fetch;
});
after(() => {
  findById.mockRestore();
  global.fetch = realFetch;
});

describe('impossible dates are a clear 400', () => {
  const get = (path) => request(app).get(`/api${path}`).set(auth(token));
  const cases = [
    ['invoice list', 'query.dateFrom', () => get('/invoices?dateFrom=2026-02-31')],
    ['invoice export', 'query.dateTo', () => get('/exports/invoices.xlsx?dateTo=2026-02-31')],
    ['payment list', 'query.dateFrom', () => get('/payments?dateFrom=2026-04-31')],
    ['vendor analytics', 'query.dateTo', () => get('/analytics/vendors?dateTo=2026-13-01')],
    ['new payment', 'body.paidOn', () => request(app).post('/api/payments').set(auth(token))
      .send({ invoiceId: String(id()), amount: 100, method: 'upi', paidOn: '2026-02-31' })],
    ['invoice edit', 'body.data.invoiceDate', () => request(app).put(`/api/invoices/${id()}`).set(auth(token))
      .send({ data: { invoiceDate: '2026-02-31' } })],
  ];
  for (const [name, path, send] of cases) {
    test(name, async () => {
      const res = await send();
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details).toEqual([{ path, message: 'This date does not exist' }]);
    });
  }

  test('real dates, including 29 February in a leap year, are still accepted', () => {
    expect(isRealDate('2028-02-29')).toBe(true);
    expect(isRealDate('2026-02-29')).toBe(false);
    expect(isRealDate('2026-02-28')).toBe(true);
    expect(invoice.list.safeParse({ dateFrom: '2026-02-28' }).success).toBe(true);
    expect(payment.list.safeParse({ dateTo: '2026-12-31' }).success).toBe(true);
  });

  test('a wrong pattern reports only the pattern', () => {
    const r = invoice.list.safeParse({ dateFrom: '31/02/2026' });
    expect(r.error.issues.map((i) => i.message)).toEqual(['Expected date as YYYY-MM-DD']);
  });

  test('a date refused by the AI service stays a 400', async () => {
    global.fetch = async () => new Response(
      JSON.stringify({ detail: { code: 'INVALID_DATE', message: 'The date 2026-02-31 does not exist' } }), { status: 400 },
    );
    try {
      // helpers.js may replace methods on the shared client, so load a fresh copy of the real one.
      const file = require.resolve('../src/services/aiClient');
      const cached = require.cache[file];
      delete require.cache[file];
      const client = require(file);
      require.cache[file] = cached;
      await expect(client.plan('from 2026-02-31 to 2026-03-31', {})).rejects.toMatchObject({ status: 400, code: 'INVALID_DATE' });
    } finally {
      global.fetch = realFetch;
    }
  });
});

describe('GSTIN state codes', () => {
  test('every official code is accepted, including the older 25', () => {
    for (const { code } of states) expect([code, isValidGstin(gstinWithState(code))]).toEqual([code, true]);
    expect(states.map((s) => s.code)).toContain('25');
  });

  test('codes that do not exist are refused even with a correct checksum', () => {
    for (const code of ['00', '39', '45', '98']) {
      expect(gstinProblem(gstinWithState(code))).toBe(`Invalid GSTIN: state code ${code} does not exist`);
    }
  });

  test('registration answers 400 and names the state code', async () => {
    const res = await request(app).post('/api/auth/register').send({
      name: 'Asha Rao', email: 'asha@example.com', password: 'Secur3pass', businessName: 'Rao Hardware', gstin: gstinWithState('45'),
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([{ path: 'body.gstin', message: 'Invalid GSTIN: state code 45 does not exist' }]);
  });
});
