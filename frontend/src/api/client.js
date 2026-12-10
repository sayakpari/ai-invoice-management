/**
 * The ONE place that knows how to reach the backend.
 *
 * - `api` is an Axios instance for the REST API (`/api/...`).
 * - `toApiError` turns any failure into the same simple shape, so pages never need to know
 *   whether the problem was a network outage or a backend error like {"error":{"code","message"}}.
 *
 * Authentication (attaching the JWT) is added in the next milestone.
 */
import axios from 'axios';

/** Backend origin. Empty string = same origin (Vite dev proxy). Never contains secrets. */
export const API_ORIGIN = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export const api = axios.create({
  baseURL: `${API_ORIGIN}/api`,
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

/**
 * Normalise an Axios error into { status, code, message, details }.
 * `status` is null when the request never got an HTTP response (backend down, network, timeout).
 */
export function toApiError(err) {
  if (err?.response) {
    const body = err.response.data?.error;
    return {
      status: err.response.status,
      code: body?.code || 'HTTP_ERROR',
      message: body?.message || `The server responded with status ${err.response.status}.`,
      details: body?.details ?? null,
    };
  }
  if (err?.code === 'ECONNABORTED') {
    return { status: null, code: 'TIMEOUT', message: 'The server took too long to respond.', details: null };
  }
  return { status: null, code: 'NETWORK_ERROR', message: 'Cannot reach the server. Check that the backend is running.', details: null };
}
