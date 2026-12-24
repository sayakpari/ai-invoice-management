/**
 * TEST-ONLY fake of the backend's auth endpoints, plugged in as the Axios adapter (the layer
 * that actually sends HTTP). Everything above it — our interceptors, tokenStorage, AuthProvider,
 * route guards and pages — runs for real. Responses copy the real contract
 * (backend/src/services/authService.js, docs/openapi.yaml). It never runs in the app.
 */
import { AxiosError } from 'axios';
import { api } from '../api/client';

export const DEMO = {
  user: { id: 'u1', name: 'Asha Rao', email: 'asha@example.com', role: 'owner', businessId: 'b1', isActive: true },
  business: { id: 'b1', name: 'Asha Stores', gstin: null },
  password: 'Secur3pass',
};

/** The only reset token the fake accepts (real tokens are 64 hex characters). */
export const RESET_TOKEN = 'a'.repeat(64);

export function installFakeBackend() {
  const requests = [];
  const accounts = new Map([[DEMO.user.email, { ...DEMO, tokenVersion: 0 }]]);
  let tokenCounter = 0;
  const tokens = new Map(); // token -> { email, tv }
  const overrides = new Map();

  const issue = (email) => {
    const token = `fake.jwt.${++tokenCounter}`;
    tokens.set(token, { email, tv: accounts.get(email).tokenVersion });
    return token;
  };
  const err = (status, code, message, details) => ({ status, data: { error: { code, message, ...(details ? { details } : {}) } } });
  const authUser = (headers) => {
    const [scheme, token] = String(headers.Authorization || '').split(' ');
    const t = scheme === 'Bearer' && tokens.get(token);
    const acc = t && accounts.get(t.email);
    return acc && acc.tokenVersion === t.tv ? acc : null;
  };

  const defaults = {
    'POST /auth/login': ({ body }) => {
      const acc = accounts.get(String(body.email).toLowerCase());
      if (!acc || acc.password !== body.password) return err(401, 'UNAUTHORIZED', 'Invalid email or password');
      return { status: 200, data: { token: issue(acc.user.email), user: acc.user, business: acc.business } };
    },
    'POST /auth/register': ({ body }) => {
      const email = String(body.email).toLowerCase();
      if (accounts.has(email)) return err(409, 'CONFLICT', 'An account with this email already exists');
      const user = { id: `u${accounts.size + 1}`, name: body.name, email, role: 'owner', businessId: 'b2', isActive: true };
      const business = { id: 'b2', name: body.businessName, gstin: body.gstin || null };
      accounts.set(email, { user, business, password: body.password, tokenVersion: 0 });
      return { status: 201, data: { token: issue(email), user, business } };
    },
    'GET /auth/me': ({ headers }) => {
      const acc = authUser(headers);
      return acc ? { status: 200, data: { user: acc.user, business: acc.business } } : err(401, 'UNAUTHORIZED', 'Invalid or expired token');
    },
    'POST /auth/forgot-password': () => ({ status: 200, data: { sent: true } }),
    'POST /auth/reset-password': ({ body }) => {
      const acc = accounts.get(String(body.email).toLowerCase());
      if (!acc || body.token !== RESET_TOKEN) return err(400, 'BAD_REQUEST', 'Reset link is invalid or has expired');
      acc.password = body.password;
      acc.tokenVersion += 1; // the real backend revokes every session
      return { status: 200, data: { reset: true } };
    },
    'POST /auth/logout': ({ headers }) => {
      const acc = authUser(headers);
      if (!acc) return err(401, 'UNAUTHORIZED', 'Authentication required');
      acc.tokenVersion += 1; // "log out everywhere"
      return { status: 200, data: { loggedOut: true } };
    },
  };

  /** Find a handler for "GET /invoices/abc": exact key first, then patterns like "GET /invoices/:id". */
  function match(table, key) {
    const entries = table instanceof Map ? [...table.entries()] : Object.entries(table);
    const exact = entries.find(([k]) => k === key);
    if (exact) return { handler: exact[1], id: null };
    for (const [pattern, handler] of entries) {
      const [method, path] = pattern.split(' ');
      const [kMethod, kPath] = key.split(' ');
      if (!path.includes(':id') || method !== kMethod) continue;
      const [before, after] = path.split(':id');
      if (kPath.startsWith(before) && kPath.endsWith(after) && kPath.length > before.length + after.length) {
        const id = kPath.slice(before.length, kPath.length - after.length);
        if (!id.includes('/')) return { handler, id: decodeURIComponent(id) };
      }
    }
    return null;
  }

  api.defaults.adapter = async (config) => {
    const url = config.url.replace(/^\/api/, '');
    const key = `${config.method.toUpperCase()} ${url}`;
    const headers = { Authorization: config.headers.Authorization };
    const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data; // FormData stays as is
    const params = config.params || {};
    requests.push({ key, headers, body, params });
    const found = match(overrides, key) || match(defaults, key);
    const result = found
      ? await found.handler({ body, headers, config, params, id: found.id, user: authUser(headers) })
      : err(404, 'NOT_FOUND', 'Route not found');
    if (result === 'NETWORK_ERROR') throw new AxiosError('Network Error', 'ERR_NETWORK', config, {});
    const response = { ...result, statusText: '', headers: result.headers || {}, config, request: {} };
    if (result.status >= 400) {
      throw new AxiosError(`Request failed with status code ${result.status}`, AxiosError.ERR_BAD_REQUEST, config, {}, response);
    }
    return response;
  };

  return {
    requests,
    /** Replace one endpoint: handler returns {status, data}, 'NETWORK_ERROR', or a Promise of either. */
    on(key, handler) { overrides.set(key, handler); },
    reset(key) { overrides.delete(key); },
    issueTokenFor(email = DEMO.user.email) { return issue(email); },
    revokeAll(email = DEMO.user.email) { accounts.get(email).tokenVersion += 1; },
    /** Change the signed-in demo user (e.g. { role: 'accountant' }) before rendering. */
    setUser(changes, email = DEMO.user.email) { const a = accounts.get(email); a.user = { ...a.user, ...changes }; },
    calls(key) { return requests.filter((r) => r.key === key); },
  };
}
