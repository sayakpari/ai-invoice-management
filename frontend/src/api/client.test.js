import { describe, test, expect } from 'vitest';
import { toApiError, api } from './client';

describe('toApiError', () => {
  test('uses the backend error format {"error":{code,message,details}}', () => {
    const err = { response: { status: 400, data: { error: { code: 'OVERPAYMENT', message: 'Payment exceeds the outstanding balance of ₹6,800.00', details: { balance: 680000 } } } } };
    expect(toApiError(err)).toEqual({ status: 400, code: 'OVERPAYMENT', message: 'Payment exceeds the outstanding balance of ₹6,800.00', details: { balance: 680000 } });
  });

  test('falls back to a generic message when the response has no error body', () => {
    expect(toApiError({ response: { status: 500, data: '<html>Internal error</html>' } }))
      .toEqual({ status: 500, code: 'HTTP_ERROR', message: 'The server responded with status 500.', details: null });
  });

  // Changed behaviour (sleeping free-tier server): a body-less 502/503/504 comes from the hosting proxy.
  test('a proxy 502/503/504 without our error body says the server is waking up', () => {
    for (const status of [502, 503, 504]) {
      expect(toApiError({ response: { status, data: '<html>Bad gateway</html>' } }))
        .toMatchObject({ status, code: 'SERVER_WAKING', message: expect.stringMatching(/waking up/) });
    }
  });

  test('distinguishes timeouts from network failures', () => {
    expect(toApiError({ code: 'ECONNABORTED' }).code).toBe('TIMEOUT');
    expect(toApiError(new Error('Network Error'))).toMatchObject({ status: null, code: 'NETWORK_ERROR' });
  });
});

describe('api client', () => {
  test('targets the backend /api prefix (same origin in development)', () => {
    expect(api.defaults.baseURL).toBe('/api');
  });
});
