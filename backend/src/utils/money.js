'use strict';
/**
 * Money is stored and computed as INTEGER PAISE (1 INR = 100 paise).
 * Floating point is only ever used at the edges (parsing user input / formatting output),
 * and parsing is done on the decimal string, never via float multiplication.
 */

/** Parse a rupee value ("1,234.50", 1234.5, "₹ 99") into integer paise. Returns null for empty input. */
function rupeesToPaise(value) {
  if (value === null || value === undefined || value === '') return null;
  let s = String(value).replace(/[₹,\s]/g, '').replace(/^INR/i, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`Invalid amount: ${value}`);
  const negative = s.startsWith('-');
  if (negative) s = s.slice(1);
  const [whole, frac = ''] = s.split('.');
  // Round half-up on the third decimal digit using string arithmetic.
  const frac3 = (frac + '000').slice(0, 3);
  let paise = BigInt(whole) * 100n + BigInt(frac3.slice(0, 2));
  if (Number(frac3[2]) >= 5) paise += 1n;
  const n = Number(paise);
  if (!Number.isSafeInteger(n)) throw new Error('Amount too large');
  return negative ? -n : n;
}

/** Format paise as an Indian-grouped rupee string: 1234567 -> "₹12,345.67". */
function formatINR(paise) {
  if (paise === null || paise === undefined) return '—';
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const p = String(abs % 100).padStart(2, '0');
  const s = String(rupees);
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}₹${rest ? `${rest},${last3}` : last3}.${p}`;
}

function isPaise(v) {
  return Number.isSafeInteger(v);
}

module.exports = { rupeesToPaise, formatINR, isPaise };
