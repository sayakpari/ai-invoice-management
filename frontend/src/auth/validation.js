/**
 * Client-side checks that mirror the backend's Zod schemas (backend/src/validators/common.js
 * and schemas.js → auth.register / auth.login). They give instant feedback; the backend still
 * validates everything and its messages are shown when it disagrees (e.g. GSTIN checksum).
 */
import { normalizeGstin, gstinProblem } from '../utils/gstin';

export { normalizeGstin };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function checkEmail(email) {
  const v = email.trim();
  if (!v) return 'Email is required';
  if (!EMAIL_RE.test(v) || v.length > 200) return 'Enter a valid email address';
  return null;
}

/** Login: the backend only requires a non-empty password (max 128) — no strength rules here. */
export function validateLogin({ email, password }) {
  const errors = {};
  const e = checkEmail(email);
  if (e) errors.email = e;
  if (!password) errors.password = 'Password is required';
  else if (password.length > 128) errors.password = 'Password is too long';
  return errors;
}

/** New password rules (backend validators/common.js): 8–128 chars with a letter and a digit, typed twice. */
function checkNewPassword(password, confirmPassword) {
  const errors = {};
  if (password.length < 8) errors.password = 'Password must be at least 8 characters';
  else if (password.length > 128) errors.password = 'Password is too long';
  else if (!/[A-Za-z]/.test(password)) errors.password = 'Password must contain a letter';
  else if (!/\d/.test(password)) errors.password = 'Password must contain a number';

  if (!confirmPassword) errors.confirmPassword = 'Please re-enter your password';
  else if (confirmPassword !== password) errors.confirmPassword = 'Passwords do not match';
  return errors;
}

export function validateForgot({ email }) {
  const e = checkEmail(email);
  return e ? { email: e } : {};
}

export function validateReset({ password, confirmPassword }) {
  return checkNewPassword(password, confirmPassword);
}

/** Register: name 1–120, password 8–128 with a letter and a digit, business name 2–200, optional GSTIN. */
export function validateRegister({ name, email, password, confirmPassword, businessName, gstin }) {
  const errors = {};
  if (!name.trim()) errors.name = 'Your name is required';
  else if (name.trim().length > 120) errors.name = 'Name must be at most 120 characters';

  const e = checkEmail(email);
  if (e) errors.email = e;

  Object.assign(errors, checkNewPassword(password, confirmPassword));

  if (businessName.trim().length < 2) errors.businessName = 'Business name must be at least 2 characters';
  else if (businessName.trim().length > 200) errors.businessName = 'Business name must be at most 200 characters';

  const g = normalizeGstin(gstin);
  const gstinError = g && gstinProblem(g);
  if (gstinError) errors.gstin = gstinError;
  return errors;
}
