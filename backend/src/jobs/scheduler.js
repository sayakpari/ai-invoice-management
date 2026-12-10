'use strict';
const cron = require('node-cron');
const env = require('../config/env');
const logger = require('../utils/logger');
const reminderJob = require('./reminderJob');
const retentionJob = require('./retentionJob');
const invoiceService = require('../services/invoiceService');

let running = false;

/** Guard against overlapping runs within this process (cross-process safety comes from dedupe keys). */
async function runAll() {
  if (running) return { skipped: 'already running' };
  running = true;
  try {
    const recovery = await invoiceService.recoverStaleProcessing();
    const reminders = await reminderJob.run();
    const retention = await retentionJob.run();
    return { ...reminders, retention, recovery };
  } finally {
    running = false;
  }
}

function start() {
  if (!env.ENABLE_SCHEDULER || env.isTest) return [];
  const tasks = [
    cron.schedule(env.REMINDER_CRON, () => runAll().catch((e) => logger.error('Scheduled job failed', { err: e.message })), { timezone: 'Asia/Kolkata' }),
    // Recover invoices abandoned in "processing" (e.g. after a crash on another instance) every 10 minutes.
    cron.schedule('*/10 * * * *', () => invoiceService.recoverStaleProcessing().catch((e) => logger.error('Processing recovery failed', { err: e.message })), { timezone: 'Asia/Kolkata' }),
    // Retry failed reminder emails every 30 minutes.
    cron.schedule('*/30 * * * *', () => reminderJob.processEmailQueue().catch((e) => logger.error('Email queue failed', { err: e.message })), { timezone: 'Asia/Kolkata' }),
  ];
  logger.info('Scheduler started', { reminderCron: env.REMINDER_CRON });
  return tasks;
}

module.exports = { start, runAll };
