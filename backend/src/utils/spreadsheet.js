'use strict';
/**
 * Safe cell builders for Excel exports (write-excel-file).
 *
 * Formula injection ("CSV/Excel injection", OWASP): text that starts with = + - @ (or tab / carriage
 * return, or their full-width forms) can be run as a formula when a user edits or re-saves the file,
 * e.g. an invoice number "=HYPERLINK(...)" read from an uploaded document. Every TEXT cell therefore
 * goes through safeText(), which prefixes such values with an apostrophe so they stay plain text.
 * Numbers and dates are written as real numbers/dates, never as text.
 */
const RISKY_START = /^[=+\-@\t\r\uFF1D\uFF0B\uFF0D\uFF20]/;

function safeText(value) {
  if (value === null || value === undefined || value === '') return null;
  // eslint-disable-next-line no-control-regex -- deliberately strips control characters
  const s = String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''); // invalid in XML
  return RISKY_START.test(s) ? `'${s}` : s;
}

// Indian digit grouping (1,23,45,678.90) with the rupee sign.
const INR_FORMAT = '[>=10000000]"₹"##\\,##\\,##\\,##0.00;[>=100000]"₹"##\\,##\\,##0.00;"₹"##,##0.00';
const DATE_FORMAT = 'dd/mm/yyyy';

const cell = {
  header: (title) => ({ value: safeText(title), fontWeight: 'bold', backgroundColor: '#EEF2FF' }),
  text: (v) => {
    const value = safeText(v);
    return value === null ? null : { type: String, value };
  },
  /** Integer paise → rupees as a real number with Indian formatting. */
  money: (paise, extra = {}) => (paise === null || paise === undefined ? null : { type: Number, value: paise / 100, format: INR_FORMAT, ...extra }),
  int: (n, extra = {}) => (n === null || n === undefined ? null : { type: Number, value: n, ...extra }),
  /** UTC-midnight Date (how the backend stores calendar dates) → Excel date shown DD/MM/YYYY. */
  date: (d) => (d ? { type: Date, value: new Date(d), format: DATE_FORMAT } : null),
  bold: (c) => (c ? { ...c, fontWeight: 'bold' } : c),
};

module.exports = { safeText, cell, INR_FORMAT, DATE_FORMAT, RISKY_START };
