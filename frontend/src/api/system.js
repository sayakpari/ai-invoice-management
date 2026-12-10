import axios from 'axios';
import { API_ORIGIN } from './client';

/**
 * GET /health on the backend (outside /api, no authentication).
 * The backend answers 200 {status:"ok", db:"connected"} or 503 {status:"degraded", db:"disconnected"}.
 * Both are valid answers, so 503 is not treated as an exception here.
 */
export async function getBackendHealth({ signal } = {}) {
  const res = await axios.get(`${API_ORIGIN}/health`, {
    signal,
    timeout: 5000,
    validateStatus: (s) => s === 200 || s === 503,
  });
  return res.data; // { status, db }
}
