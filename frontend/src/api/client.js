/**
 * The ONE place that knows how to reach the backend.
 *
 * - `api` is an Axios instance for the REST API (`/api/...`).
 * - A request interceptor attaches `Authorization: Bearer <token>` when the user is signed in.
 * - A response interceptor ends the session when the backend rejects that token (401).
 * - Slow or proxy-failed requests (a sleeping free-tier server) light up the "waking up" banner, and safe
 *   GET requests are retried for a while (api/serverWake.js).
 * - `toApiError` turns any failure into the same simple shape, so pages never need to know
 *   whether the problem was a network outage or a backend error like {"error":{"code","message"}}.
 */
import axios from 'axios';
import { getToken, expireSession } from '../auth/tokenStorage';
import { wakeConfig, markWaking, clearWaking, looksLikeSleepingServer } from './serverWake';

/** Backend origin. Empty string = same origin (Vite dev proxy). Never contains secrets. */
export const API_ORIGIN = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export const api = axios.create({
  baseURL: `${API_ORIGIN}/api`,
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

// Runs before every request: add the token (if any). Requests that set their own
// Authorization header, or opt out with `skipAuth: true`, are left alone.
let requestSeq = 0;

api.interceptors.request.use((config) => {
  // Waking-up detection: if this request is still running after a few seconds, say so.
  if (!config.wake) config.wake = { id: ++requestSeq, startedAt: Date.now(), attempt: 0 };
  clearTimeout(config.wake.timer);
  config.wake.timer = setTimeout(() => markWaking(config.wake.id), wakeConfig.slowAfterMs);
  const token = getToken();
  if (token && !config.skipAuth && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Runs after every response. A 401 on a request that CARRIED our token means the token is
// expired, revoked or invalid → clear it and tell the app. A 401 without a token (e.g. a wrong
// password on the login form) is just an error for that form, not an expired session.
const SAFE_TO_RETRY = new Set(['get', 'head']);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function finish(config) {
  if (!config?.wake) return;
  clearTimeout(config.wake.timer);
  clearWaking(config.wake.id);
}

api.interceptors.response.use(
  (response) => {
    finish(response.config);
    return response;
  },
  async (error) => {
    const config = error.config;
    // A sleeping server: retry GETs (never POST/PUT/DELETE, which could run twice) until the window ends.
    if (config?.wake && looksLikeSleepingServer(error) && SAFE_TO_RETRY.has(String(config.method).toLowerCase())
      && !config.signal?.aborted && Date.now() - config.wake.startedAt < wakeConfig.retryWindowMs) {
      clearTimeout(config.wake.timer);
      markWaking(config.wake.id);
      const delays = wakeConfig.retryDelaysMs;
      await sleep(delays[Math.min(config.wake.attempt, delays.length - 1)]);
      config.wake.attempt += 1;
      if (!config.signal?.aborted) return api(config);
    }
    finish(config);
    const sentToken = error.config?.headers?.Authorization;
    if (error.response?.status === 401 && sentToken && sentToken === `Bearer ${getToken()}`) {
      expireSession(error.response.data?.error?.message);
    }
    return Promise.reject(error);
  },
);

/**
 * Normalise an Axios error into { status, code, message, details }.
 * `status` is null when the request never got an HTTP response (backend down, network, timeout).
 */
export function toApiError(err) {
  if (err?.response) {
    const body = err.response.data?.error;
    if (!body && [502, 503, 504].includes(err.response.status)) {
      return { status: err.response.status, code: 'SERVER_WAKING', message: 'The server is waking up (it sleeps when nobody uses it). Please try again in a moment.', details: null };
    }
    return {
      status: err.response.status,
      code: body?.code || 'HTTP_ERROR',
      message: body?.message || `The server responded with status ${err.response.status}.`,
      details: body?.details ?? null,
    };
  }
  if (err?.code === 'ECONNABORTED') {
    return { status: null, code: 'TIMEOUT', message: 'The server took too long to respond. If it was asleep it may be ready now: please try again.', details: null };
  }
  return { status: null, code: 'NETWORK_ERROR', message: 'Cannot reach the server. Check that the backend is running.', details: null };
}

/**
 * Turn backend validation details ([{ path: 'body.email', message }]) into { email: message }
 * so forms can show each message under the right field.
 */
export function fieldErrorsFrom(apiError) {
  const out = {};
  if (!Array.isArray(apiError?.details)) return out;
  for (const d of apiError.details) {
    const field = String(d.path || '').replace(/^body\./, '');
    if (field && !out[field]) out[field] = d.message;
  }
  return out;
}
