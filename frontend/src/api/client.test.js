import { describe, test, expect } from 'vitest';
import { toApiError, api } from './client';

describe('toApiError', () => {
  test('uses the backend error format {"error":{code,message,details}}', () => {
    const err = { response: { status: 400, data: { error: { code: 'OVERPAYMENT', message: 'Payment exceeds the outstanding balance of ₹6,800.00', details: { balance: 680000 } } } } };
    expect(toApiError(err)).toEqual({ status: 400, code: 'OVERPAYMENT', message: 'Payment exceeds the outstanding balance of ₹6,800.00', details: { balance: 680000 } });
  });

  test('falls back to a generic message when the response has no error body', () => {
    expect(toApiError({ response: { status: 502, data: '<html>Bad gateway</html>' } }))
      .toEqual({ status: 502, code: 'HTTP_ERROR', message: 'The server responded with status 502.', details: null });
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
