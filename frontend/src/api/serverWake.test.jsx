/** "Server is waking up": banner for slow / proxy-failed requests, safe retries for GET only. MOCKED backend. */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { installFakeBackend } from '../test/fakeBackend';
import { api, toApiError } from './client';
import { wakeConfig, isServerWaking, looksLikeSleepingServer } from './serverWake';
import ServerWakeBanner from '../components/ServerWakeBanner';
import { renderApp } from '../test/renderApp';
import { getBackendHealth } from './system';
import { setToken, reloadTokenFromStorage } from '../auth/tokenStorage';

vi.mock('./system', () => ({ getBackendHealth: vi.fn() }));

const PROXY_503 = { status: 503, data: '<html>Service waking up</html>' }; // hosting proxy, not our backend
const later = (ms, value) => new Promise((r) => { setTimeout(() => r(value), ms); });

let backend;
beforeEach(() => {
  backend = installFakeBackend();
  vi.mocked(getBackendHealth).mockResolvedValue({ status: 'ok', db: 'connected' });
  Object.assign(wakeConfig, { slowAfterMs: 30, retryWindowMs: 2000, retryDelaysMs: [10, 20] });
});

describe('server waking up', () => {
  test('a GET answered by the proxy with 503 is retried until the server is up, with the banner meanwhile', async () => {
    let calls = 0;
    backend.on('GET /ping', () => { calls += 1; return calls < 3 ? PROXY_503 : { status: 200, data: { ok: true } }; });
    render(<ServerWakeBanner />);
    const p = api.get('/ping');
    expect(await screen.findByText(/The server is waking up/)).toBeInTheDocument();
    await expect(p).resolves.toMatchObject({ data: { ok: true } });
    expect(calls).toBe(3);
    await waitFor(() => expect(screen.queryByText(/The server is waking up/)).not.toBeInTheDocument());
  });

  test('a request that is merely slow shows the banner until it finishes', async () => {
    backend.on('GET /slow', () => later(150, { status: 200, data: { ok: true } }));
    render(<ServerWakeBanner />);
    const p = api.get('/slow');
    expect(await screen.findByRole('status')).toHaveTextContent('up to a minute');
    await act(() => p);
    expect(isServerWaking()).toBe(false);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  test('a POST is never retried (it could run twice) and explains the wake-up', async () => {
    let calls = 0;
    backend.on('POST /payments', () => { calls += 1; return PROXY_503; });
    const err = await api.post('/payments', { amount: 1 }).catch((e) => e);
    expect(calls).toBe(1);
    expect(toApiError(err)).toMatchObject({ code: 'SERVER_WAKING', message: expect.stringMatching(/waking up/) });
    expect(isServerWaking()).toBe(false);
  });

  test('a 503 with our own JSON error body is a real answer: no retry, message kept', async () => {
    let calls = 0;
    backend.on('GET /ai-thing', () => { calls += 1; return { status: 503, data: { error: { code: 'AI_UNAVAILABLE', message: 'AI service unavailable' } } }; });
    const err = await api.get('/ai-thing').catch((e) => e);
    expect(calls).toBe(1);
    expect(toApiError(err).message).toBe('AI service unavailable');
  });

  test('retries stop after the window and the error reaches the page', async () => {
    Object.assign(wakeConfig, { retryWindowMs: 60, retryDelaysMs: [15] });
    let calls = 0;
    backend.on('GET /down', () => { calls += 1; return 'NETWORK_ERROR'; });
    const err = await api.get('/down').catch((e) => e);
    expect(calls).toBeGreaterThan(1);
    expect(toApiError(err).code).toBe('NETWORK_ERROR');
    expect(isServerWaking()).toBe(false);
  });

  test('a cancelled request is not treated as a sleeping server', () => {
    expect(looksLikeSleepingServer({ code: 'ERR_CANCELED' })).toBe(false);
    expect(looksLikeSleepingServer({ code: 'ERR_NETWORK' })).toBe(true);
    expect(looksLikeSleepingServer({ response: { status: 502, data: '' } })).toBe(true);
    expect(looksLikeSleepingServer({ response: { status: 500, data: '' } })).toBe(false);
  });

  test('the banner also shows on the sign-in page while a saved session is being checked', async () => {
    backend.on('GET /auth/me', () => later(200, { status: 401, data: { error: { code: 'UNAUTHORIZED', message: 'Invalid or expired token' } } }));
    setToken('fake.jwt.slow');
    reloadTokenFromStorage();
    renderApp('/');
    expect(await screen.findByText(/The server is waking up/)).toBeInTheDocument();
    expect(screen.getByText('Checking your session…')).toBeInTheDocument();
  });
});
