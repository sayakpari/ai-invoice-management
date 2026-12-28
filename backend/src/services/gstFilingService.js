'use strict';
/**
 * GST filing REMINDERS (not filing). The app never files returns and never claims a date is official:
 * due dates change with government notifications, extensions and the filing scheme (monthly vs QRMP),
 * so every date is shown with "Confirm on the GST portal".
 *
 * Settings live in Business.settings.gstFiling and are configurable per business:
 *   enabled, remindDaysBefore (0–15), returns: [{ code, label, dayOfMonth (1–31), enabled }]
 * Defaults are the common monthly-filer due days: GSTR-1 on the 11th, GSTR-3B on the 20th of the
 * month after the tax period.
 */
const { toDateOnlyString } = require('../utils/dates');

const DISCLAIMER = 'These are reminders based on your settings, not official dates. Confirm on the GST portal (gst.gov.in): due dates change with government notifications, extensions and your filing scheme (monthly or QRMP).';

const DEFAULT_RETURNS = [
  { code: 'GSTR-1', label: 'GSTR-1 (outward supplies)', dayOfMonth: 11, enabled: true },
  { code: 'GSTR-3B', label: 'GSTR-3B (summary return and tax payment)', dayOfMonth: 20, enabled: true },
];
const DEFAULT_REMIND_DAYS = 3;

/** Effective settings for a business (defaults filled in). */
function settingsFor(business) {
  const s = business?.settings?.gstFiling || {};
  const returns = Array.isArray(s.returns) && s.returns.length ? s.returns : DEFAULT_RETURNS;
  return {
    enabled: s.enabled !== false,
    remindDaysBefore: Number.isInteger(s.remindDaysBefore) ? s.remindDaysBefore : DEFAULT_REMIND_DAYS,
    returns: returns.map((r) => ({ code: r.code, label: r.label || r.code, dayOfMonth: r.dayOfMonth, enabled: r.enabled !== false })),
    usingDefaults: !(Array.isArray(s.returns) && s.returns.length),
  };
}

/** Due date in a month; a day past the month's end (e.g. 31 in February) moves to the last day. */
function dueDateIn(year, month0, day) {
  const last = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month0, Math.min(day, last)));
}

/**
 * Next due date (today or later) for every enabled return, soonest first.
 * `period` is the tax month the return is for (the month before the due month), as "YYYY-MM".
 */
function upcoming(settings, today) {
  if (!settings.enabled) return [];
  const items = [];
  for (const r of settings.returns) {
    if (!r.enabled) continue;
    let due = dueDateIn(today.getUTCFullYear(), today.getUTCMonth(), r.dayOfMonth);
    if (due < today) due = dueDateIn(today.getUTCFullYear(), today.getUTCMonth() + 1, r.dayOfMonth);
    const period = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() - 1, 1));
    const daysLeft = Math.round((due - today) / 86400000);
    items.push({
      code: r.code,
      label: r.label,
      period: toDateOnlyString(period).slice(0, 7),
      dueDate: toDateOnlyString(due),
      daysLeft,
      remind: daysLeft <= settings.remindDaysBefore,
      confirmOnPortal: true,
    });
  }
  return items.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.code.localeCompare(b.code));
}

function forBusiness(business, today) {
  const settings = settingsFor(business);
  return {
    items: upcoming(settings, today),
    settings: { enabled: settings.enabled, remindDaysBefore: settings.remindDaysBefore, returns: settings.returns, usingDefaults: settings.usingDefaults },
    businessHasGstin: Boolean(business?.gstin),
    disclaimer: DISCLAIMER,
  };
}

module.exports = { forBusiness, settingsFor, upcoming, dueDateIn, DEFAULT_RETURNS, DISCLAIMER };
