/**
 * Authentication endpoints (backend: src/routes/index.js → authController → authService).
 * Each function returns the backend's JSON body unchanged.
 *
 *   POST /api/auth/register  {name, email, password, businessName, gstin?} → 201 {token, user, business}
 *   POST /api/auth/login     {email, password}                             → 200 {token, user, business}
 *   GET  /api/auth/me        (Bearer token)                                → 200 {user, business}
 *   POST /api/auth/logout    (Bearer token)                                → 200 {loggedOut: true}
 *                            "log out everywhere": revokes every token issued to this user.
 */
import { api } from './client';

export async function register({ name, email, password, businessName, gstin }) {
  const body = { name, email, password, businessName };
  if (gstin) body.gstin = gstin; // optional: only sent when filled in
  const { data } = await api.post('/auth/register', body, { skipAuth: true });
  return data;
}

export async function login({ email, password }) {
  const { data } = await api.post('/auth/login', { email, password }, { skipAuth: true });
  return data;
}

export async function getMe({ signal } = {}) {
  const { data } = await api.get('/auth/me', { signal });
  return data;
}

export async function logout() {
  const { data } = await api.post('/auth/logout');
  return data;
}

/**
 * POST /api/auth/forgot-password {email} → 200 {sent: true}, or {sent: false, reason: 'EMAIL_NOT_CONFIGURED'} when the
 * server cannot send email. The answer is the same whether or not the account exists.
 */
export async function forgotPassword({ email }) {
  const { data } = await api.post('/auth/forgot-password', { email }, { skipAuth: true });
  return data;
}

/** POST /api/auth/reset-password {email, token, password} → 200 {reset: true}. Also used to accept a team invite. */
export async function resetPassword({ email, token, password }) {
  const { data } = await api.post('/auth/reset-password', { email, token, password }, { skipAuth: true });
  return data;
}
