/**
 * Indian display formats used on every screen.
 *   Money: the backend sends INTEGER PAISE (₹1 = 100 paise) so totals are exact → shown as ₹1,18,000.00
 *   Dates: the backend sends "YYYY-MM-DD" (or an ISO timestamp at UTC midnight) → shown as DD/MM/YYYY
 */
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inrWhole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

export const EMPTY = '—';

/** 1180000 → "₹11,800.00"; null → "—". */
export function formatINR(paise, { whole = false } = {}) {
  if (paise == null || !Number.isFinite(paise)) return EMPTY;
  return (whole ? inrWhole : inr).format(paise / 100);
}

/** Paise → the plain number a user edits in a form: 1180050 → "11800.50"; null → "". */
export function paiseToInput(paise) {
  if (paise == null) return '';
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/**
 * What a user typed → paise, without floating-point errors ("0.1 + 0.2").
 * Accepts "11,800.50", "₹ 11800", "-5.00". Returns { value } or { error }. Empty → { value: null }.
 */
export function parseRupees(text, { allowNegative = false } = {}) {
  const raw = String(text ?? '').replace(/[₹,\s]/g, '');
  if (raw === '') return { value: null };
  const m = /^(-)?(\d{1,11})(?:\.(\d{1,2}))?$/.exec(raw);
  if (!m) return { error: 'Enter an amount like 11800.50' };
  if (m[1] && !allowNegative) return { error: 'Amount cannot be negative' };
  const paise = Number(m[2]) * 100 + Number((m[3] || '').padEnd(2, '0'));
  return { value: m[1] ? -paise : paise };
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})/;

/** "2026-11-01" or "2026-11-01T00:00:00.000Z" → "01/11/2026"; null → "—". */
export function formatDate(value) {
  if (!value) return EMPTY;
  const m = DATE_ONLY.exec(String(value));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : EMPTY;
}

/** "2026-11-01" → "01/11/2026" for a form field (empty string when missing). */
export function isoToDisplay(value) {
  const m = DATE_ONLY.exec(String(value || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/**
 * "01/11/2026" (also 1/11/2026, 01-11-2026, 01.11.2026) → "2026-11-01".
 * Returns { value } or { error }. Empty → { value: null }. Impossible dates (31/02) are rejected.
 */
export function parseDisplayDate(text) {
  const t = String(text ?? '').trim();
  if (!t) return { value: null };
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (!m) return { error: 'Use DD/MM/YYYY' };
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d || y < 1990 || y > 2100) {
    return { error: 'This date does not exist' };
  }
  return { value: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
}

const dateTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });

/** A real timestamp (e.g. createdAt) in India time: "24/12/2026, 09:30 pm". */
export function formatDateTime(value) {
  if (!value) return EMPTY;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? EMPTY : dateTime.format(d);
}

/** "2026-11" → "Nov 2026". */
export function formatMonth(key) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  if (!m) return EMPTY;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** 1536000 → "1.5 MB". */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return EMPTY;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 0.93 → "93%". */
export function formatPercent(fraction) {
  return fraction == null ? EMPTY : `${Math.round(fraction * 100)}%`;
}
