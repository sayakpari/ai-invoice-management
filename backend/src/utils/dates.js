'use strict';
/**
 * Business-day logic runs in India Standard Time (UTC+05:30, no DST).
 * Invoice dates are stored as UTC midnight of the calendar date (e.g. 2026-03-15T00:00:00Z)
 * so a date never shifts when rendered in another timezone.
 */
const IST_OFFSET_MS = 330 * 60 * 1000;

/** Calendar date (UTC-midnight Date) of "today" in IST. */
function todayIST(now = new Date()) {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

/** Parse "YYYY-MM-DD" (or ISO string) into a UTC-midnight Date; null on empty. */
function parseDateOnly(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!m) throw new Error(`Invalid date: ${value}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.getUTCMonth() !== Number(m[2]) - 1) throw new Error(`Invalid date: ${value}`);
  return d;
}

/** True only for a "YYYY-MM-DD" string that is a real calendar date (31 February is not). */
function isRealDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function toDateOnlyString(d) {
  return d ? d.toISOString().slice(0, 10) : null;
}

function startOfMonth(d) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

function daysBetween(a, b) {
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

/** UTC-midnight Date or "YYYY-MM-DD" → "DD/MM/YYYY" (Indian format, for messages). */
function toDisplayDate(d) {
  const s = d instanceof Date ? toDateOnlyString(d) : String(d || '');
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

module.exports = { todayIST, addDays, parseDateOnly, isRealDate, toDateOnlyString, startOfMonth, daysBetween, toDisplayDate };
