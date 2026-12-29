'use strict';
/**
 * Payment reminder job.
 *
 * Stages (relative to due date, in IST calendar days):
 *   due_3d   : 3 days before      due_1d : 1 day before
 *   due_0d   : on the due date    overdue: any day after the due date (sent once)
 *
 * Duplicate prevention: each (invoice, stage[, dueDate]) gets a dedupeKey; the unique index
 * {businessId, dedupeKey} guarantees a reminder is created at most once — even if two job
 * runs overlap or the server restarts mid-run. If the due date is edited, the key changes,
 * so the new schedule produces fresh reminders.
 *
 * Email is sent only when SMTP is configured AND the business opted in AND the recipient user
 * opted in (consent). Failed sends are retried with exponential backoff, max 3 attempts.
 */
const { Invoice, Business, User, Notification } = require('../models');
const notifications = require('../services/notificationService');
const emailService = require('../services/emailService');
const { todayIST, daysBetween, toDateOnlyString, toDisplayDate } = require('../utils/dates');
const gstFiling = require('../services/gstFilingService');
const { formatINR } = require('../utils/money');
const logger = require('../utils/logger');

const MAX_EMAIL_ATTEMPTS = 3;
const STAGES = { 3: 'due_3d', 1: 'due_1d', 0: 'due_0d' };
const TYPE_FOR = { due_3d: 'payment_due_soon', due_1d: 'payment_due_tomorrow', due_0d: 'payment_due_today', overdue: 'payment_overdue' };

function stageFor(dueDate, today) {
  const days = daysBetween(today, dueDate); // positive = in the future
  if (days < 0) return 'overdue';
  return STAGES[days] || null;
}

function texts(stage, inv) {
  const d = inv.data;
  const balance = formatINR(d.grandTotal - inv.amountPaid);
  const ref = `${d.invoiceNumber} from ${d.vendor?.name || 'vendor'}`;
  const due = toDateOnlyString(d.dueDate);
  switch (stage) {
    case 'due_3d': return [`Payment due in 3 days`, `${balance} is due on ${due} for invoice ${ref}.`];
    case 'due_1d': return [`Payment due tomorrow`, `${balance} is due tomorrow (${due}) for invoice ${ref}.`];
    case 'due_0d': return [`Payment due today`, `${balance} is due today for invoice ${ref}.`];
    default: return [`Payment overdue`, `Invoice ${ref} was due on ${due}. Outstanding: ${balance}.`];
  }
}

async function emailRecipients(businessId) {
  const users = await User.find({ businessId, isActive: true, role: { $in: ['owner', 'accountant'] }, 'notificationPrefs.emailReminders': true }).select('email').lean();
  return users.map((u) => u.email);
}

/** Create due reminders for every business, or only for `businessIds`. Returns counts (useful for the admin trigger + tests). */
async function createReminders(now = new Date(), businessIds = null) {
  const today = todayIST(now);
  const horizon = new Date(today.getTime() + 3 * 86400000);
  const cursor = Invoice.find({
    ...(businessIds ? { businessId: { $in: businessIds } } : {}),
    status: 'verified',
    paymentStatus: { $ne: 'paid' },
    'data.dueDate': { $lte: horizon },
  }).select('businessId data.invoiceNumber data.vendor.name data.dueDate data.grandTotal amountPaid').lean().cursor();

  const businessCache = new Map();
  let created = 0;
  let skipped = 0;
  for await (const inv of cursor) {
    const stage = stageFor(new Date(inv.data.dueDate), today);
    if (!stage) continue;
    const bid = String(inv.businessId);
    if (!businessCache.has(bid)) {
      const business = await Business.findById(inv.businessId).select('settings').lean();
      const wantsEmail = Boolean(business?.settings?.reminderEmailsEnabled);
      businessCache.set(bid, { recipients: wantsEmail ? await emailRecipients(inv.businessId) : [] });
    }
    const { recipients } = businessCache.get(bid);
    const [title, message] = texts(stage, inv);
    const emailRequested = recipients.length > 0;
    const res = await notifications.create({
      businessId: inv.businessId,
      type: TYPE_FOR[stage],
      title,
      message,
      invoiceId: inv._id,
      dedupeKey: `${inv._id}:${stage}:${toDateOnlyString(inv.data.dueDate)}`,
      email: emailRequested
        ? { status: 'pending', attempts: 0, nextAttemptAt: new Date(), recipients }
        : { status: 'not_requested' },
    });
    if (res.created) created += 1;
    else skipped += 1;
  }
  return { created, skippedDuplicates: skipped };
}

const monthName = (period) => new Date(`${period}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * GST filing reminders: for each business WITH a GSTIN and reminders enabled, an in-app notification
 * (and email, if the business and user opted in) when a return is due within remindDaysBefore days.
 * One reminder per (return, tax period, due date) thanks to the dedupeKey.
 */
async function createGstFilingReminders(now = new Date(), businessIds = null) {
  const today = todayIST(now);
  let created = 0;
  let skipped = 0;
  const cursor = Business.find({ ...(businessIds ? { _id: { $in: businessIds } } : {}), gstin: { $exists: true, $nin: [null, ''] }, 'settings.gstFiling.enabled': { $ne: false } })
    .select('gstin settings').lean().cursor();
  for await (const business of cursor) {
    const due = gstFiling.upcoming(gstFiling.settingsFor(business), today).filter((i) => i.remind);
    if (!due.length) continue;
    const recipients = business.settings?.reminderEmailsEnabled ? await emailRecipients(business._id) : [];
    for (const item of due) {
      const when = item.daysLeft === 0 ? 'today' : item.daysLeft === 1 ? 'tomorrow' : `in ${item.daysLeft} days`;
      const res = await notifications.create({
        businessId: business._id,
        type: 'gst_filing_due',
        title: `${item.code} due ${when} (${toDisplayDate(item.dueDate)})`,
        message: `${item.label} for ${monthName(item.period)} is due on ${toDisplayDate(item.dueDate)} according to your reminder settings. Confirm on the GST portal: dates can change.`,
        dedupeKey: `gst:${item.code}:${item.period}:${item.dueDate}`,
        email: recipients.length ? { status: 'pending', attempts: 0, nextAttemptAt: new Date(), recipients } : { status: 'not_requested' },
      });
      if (res.created) created += 1;
      else skipped += 1;
    }
  }
  return { created, skippedDuplicates: skipped };
}

/** Send pending/failed reminder emails with retry + exponential backoff. */
async function processEmailQueue(now = new Date()) {
  const due = await Notification.find({
    'email.status': { $in: ['pending', 'failed'] },
    'email.attempts': { $lt: MAX_EMAIL_ATTEMPTS },
    'email.nextAttemptAt': { $lte: now },
  }).limit(200);

  let sent = 0;
  let failed = 0;
  let skipped = 0;
  for (const n of due) {
    // Claim atomically so two workers never send the same email.
    const claimed = await Notification.findOneAndUpdate(
      { _id: n._id, 'email.attempts': n.email.attempts, 'email.status': n.email.status },
      { $inc: { 'email.attempts': 1 }, $set: { 'email.status': 'pending' } },
      { new: true },
    );
    if (!claimed) continue;
    try {
      const result = await emailService.send({
        to: claimed.email.recipients.join(','),
        subject: `[${claimed.type === 'gst_filing_due' ? 'GST filing reminder' : 'Payment reminder'}] ${claimed.title}`,
        text: `${claimed.message}\n\nThis reminder was sent because email reminders are enabled for your business in AI Invoice Management settings.`,
      });
      if (result.delivered) {
        claimed.email.status = 'sent';
        claimed.email.sentAt = new Date();
        sent += 1;
      } else {
        claimed.email.status = 'skipped';
        claimed.email.lastError = 'Email provider not configured';
        skipped += 1;
      }
    } catch (err) {
      const attempts = claimed.email.attempts;
      claimed.email.status = 'failed';
      claimed.email.lastError = String(err.message).slice(0, 500);
      claimed.email.nextAttemptAt = new Date(Date.now() + 2 ** attempts * 5 * 60 * 1000); // 10m, 20m, ...
      failed += 1;
    }
    await claimed.save();
  }
  return { sent, failed, skipped };
}

async function run(now = new Date()) {
  const reminders = await createReminders(now);
  const gstReminders = await createGstFilingReminders(now);
  const emails = await processEmailQueue(now);
  logger.info('Reminder job finished', { ...reminders, gstReminders, ...emails });
  return { reminders, gstReminders, emails };
}

module.exports = { run, createReminders, createGstFilingReminders, processEmailQueue, stageFor };
