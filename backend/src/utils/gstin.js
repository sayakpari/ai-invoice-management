'use strict';
/**
 * GSTIN format + checksum validation (used for input validation of profile/vendor GSTINs).
 * The full GST validation engine lives in the Python ai-service; this mirror exists so the
 * API can reject malformed GSTINs synchronously without a network call.
 *
 * Structure: 2-digit state code | 10-char PAN | entity number | 'Z' (default) | checksum
 */
const { states } = require('../data/gst-state-codes.json');

const STATE_CODES = new Set(states.map((s) => s.code));
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][A-Z0-9][0-9A-Z]$/;

function checksumChar(first14) {
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const value = CHARS.indexOf(first14[i]);
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

function normalizeGstin(v) {
  return v ? String(v).toUpperCase().replace(/\s/g, '') : v;
}

/** Why a GSTIN is not acceptable, or null when it is well-formed. */
function gstinProblem(v) {
  const g = normalizeGstin(v);
  if (!g || !GSTIN_RE.test(g)) return 'Invalid GSTIN (format or checksum)';
  if (!STATE_CODES.has(g.slice(0, 2))) return `Invalid GSTIN: state code ${g.slice(0, 2)} does not exist`;
  return checksumChar(g.slice(0, 14)) === g[14] ? null : 'Invalid GSTIN (format or checksum)';
}

function isValidGstin(v) {
  return gstinProblem(v) === null;
}

module.exports = { isValidGstin, gstinProblem, normalizeGstin, checksumChar };
