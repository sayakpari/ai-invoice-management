'use strict';
const h = require('./helpers');
const reminderJob = require('../src/jobs/reminderJob');
const emailService = require('../src/services/emailService');
const { todayIST, addDays, toDateOnlyString } = require('../src/utils/dates');

const { app, request, expect, describe, test, before, after, beforeEach, spyOn } = h;

before(h.startDb);
after(h.stopDb);

let O;
const NOW = new Date('2026-12-10T05:00:00Z'); // 10:30 IST
const today = todayIST(NOW);
const due = (days) => toDateOnlyString(addDays(today, days));

beforeEach(async () => {
  await h.clearDb();
  h.resetAiMock();
  O = await h.registerOwner();
});

describe('reminder stages', () => {
  test('stageFor maps days-until-due to the configured schedule', () => {
    expect(reminderJob.stageFor(addDays(today, 3), today)).toBe('due_3d');
    expect(reminderJob.stageFor(addDays(today, 2), today)).toBeNull();
    expect(reminderJob.stageFor(addDays(today, 1), today)).toBe('due_1d');
    expect(reminderJob.stageFor(today, today)).toBe('due_0d');
    expect(reminderJob.stageFor(addDays(today, -4), today)).toBe('overdue');
  });

  test('creates one in-app reminder per invoice stage and never duplicates on re-runs', async () => {
    await h.createVerifiedInvoice(O.token, h.sampleInvoice({ invoiceNumber: 'D3', dueDate: due(3) }));
    await h.createVerifiedInvoice(O.token, h.sampleInvoice({ invoiceNumber: 'D0', dueDate: due(0), vendor: { name: 'V2', gstin: h.GSTIN.vendorKA } }));
    await h.createVerifiedInvoice(O.token, h.sampleInvoice({ invoiceNumber: 'OD', dueDate: due(-5), vendor: { name: 'V3', gstin: h.GSTIN.other } }));
    await h.createVerifiedInvoice(O.token, h.sampleInvoice({ invoiceNumber: 'D10', dueDate: due(10), vendor: { name: 'V4', gstin: null } }));

    const first = await reminderJob.createReminders(NOW);
    expect(first).toEqual({ created: 3, skippedDuplicates: 0 });
    const again = await reminderJob.createReminders(NOW);
    expect(again).toEqual({ created: 0, skippedDuplicates: 3 });
    // concurrent runs also cannot double-create
    await Promise.all([reminderJob.createReminders(NOW), reminderJob.createReminders(NOW)]);
    const types = (await h.models.Notification.find({ type: /^payment_/ }).lean()).map((n) => n.type).sort();
    expect(types).toEqual(['payment_due_soon', 'payment_due_today', 'payment_overdue']);
  });

  test('paid invoices get no reminders', async () => {
    const inv = await h.createVerifiedInvoice(O.token, h.sampleInvoice({ dueDate: due(1) }));
    await request(app).post('/api/payments').set(h.auth(O.token)).send({ invoiceId: inv.id, amount: 1180000 });
    expect((await reminderJob.createReminders(NOW)).created).toBe(0);
  });
});

describe('email reminders require consent and configuration', () => {
  test('no email is queued unless the business AND the user opted in', async () => {
    await h.createVerifiedInvoice(O.token, h.sampleInvoice({ dueDate: due(0) }));
    await reminderJob.createReminders(NOW);
    const n = await h.models.Notification.findOne({ type: 'payment_due_today' }).lean();
    expect(n.email.status).toBe('not_requested');
  });

  test('opted-in reminders are emailed once; failures are retried with backoff and capped', async () => {
    await request(app).put('/api/business/profile').set(h.auth(O.token)).send({ settings: { reminderEmailsEnabled: true } });
    await request(app).put('/api/auth/profile').set(h.auth(O.token)).send({ notificationPrefs: { emailReminders: true } });
    await h.createVerifiedInvoice(O.token, h.sampleInvoice({ dueDate: due(1) }));
    await reminderJob.createReminders(NOW);

    const send = spyOn(emailService, 'send').mockRejectedValueOnce(new Error('SMTP timeout')).mockResolvedValue({ delivered: true });
    const r1 = await reminderJob.processEmailQueue(new Date());
    expect(r1).toMatchObject({ sent: 0, failed: 1 });
    let n = await h.models.Notification.findOne({ type: 'payment_due_tomorrow' }).lean();
    expect(n.email).toMatchObject({ status: 'failed', attempts: 1, lastError: 'SMTP timeout' });
    expect(n.email.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    // Not retried before the backoff elapses
    expect((await reminderJob.processEmailQueue(new Date())).failed + (await reminderJob.processEmailQueue(new Date())).sent).toBe(0);
    // After backoff: delivered, then never sent again
    const later = new Date(Date.now() + 60 * 60 * 1000);
    expect(await reminderJob.processEmailQueue(later)).toMatchObject({ sent: 1 });
    expect(await reminderJob.processEmailQueue(later)).toMatchObject({ sent: 0, failed: 0 });
    n = await h.models.Notification.findOne({ type: 'payment_due_tomorrow' }).lean();
    expect(n.email.status).toBe('sent');
    expect(n.email.recipients).toEqual([O.email]);
    expect(send).toHaveBeenCalledTimes(2);
    send.mockRestore();
  });

  test('without SMTP configured the email is recorded as skipped (not faked as sent)', async () => {
    await request(app).put('/api/business/profile').set(h.auth(O.token)).send({ settings: { reminderEmailsEnabled: true } });
    await request(app).put('/api/auth/profile').set(h.auth(O.token)).send({ notificationPrefs: { emailReminders: true } });
    await h.createVerifiedInvoice(O.token, h.sampleInvoice({ dueDate: due(0) }));
    await reminderJob.createReminders(NOW);
    expect(await reminderJob.processEmailQueue(new Date())).toMatchObject({ skipped: 1, sent: 0 });
  });
});

describe('notification API', () => {
  test('list, unread count, mark read and mark all read', async () => {
    await h.createVerifiedInvoice(O.token, h.sampleInvoice({ dueDate: due(0) }));
    await h.createVerifiedInvoice(O.token, h.sampleInvoice({ invoiceNumber: 'X2', dueDate: due(-2), vendor: { name: 'Other', gstin: h.GSTIN.vendorKA } }));
    await reminderJob.createReminders(NOW);
    const list = await request(app).get('/api/notifications').set(h.auth(O.token));
    expect(list.body.unread).toBe(2);
    const one = await request(app).put(`/api/notifications/${list.body.items[0].id}/read`).set(h.auth(O.token));
    expect(one.body.read).toBe(true);
    expect((await request(app).get('/api/notifications?unreadOnly=true').set(h.auth(O.token))).body.items).toHaveLength(1);
    await request(app).put('/api/notifications/read-all').set(h.auth(O.token));
    expect((await request(app).get('/api/notifications').set(h.auth(O.token))).body.unread).toBe(0);
  });
});
