'use strict';
const cron = require('node-cron');
const env = require('../config/env');
const logger = require('../utils/logger');
const reminderJob = require('./reminderJob');
const retentionJob = require('./retentionJob');

let running = false;

/** Guard against overlapping runs within this process (cross-process safety comes from dedupe keys). */
async function runAll() {
  if (running) return { skipped: 'already running' };
  running = true;
  try {
    const reminders = await reminderJob.run();
    const retention = await retentionJob.run();
    return { ...reminders, retention };
  } finally {
    running = false;
  }
}

function start() {
  if (!env.ENABLE_SCHEDULER || env.isTest) return [];
  const tasks = [
    cron.schedule(env.REMINDER_CRON, () => runAll().catch((e) => logger.error('Scheduled job failed', { err: e.message })), { timezone: 'Asia/Kolkata' }),
    // Retry failed reminder emails every 30 minutes.
    cron.schedule('*/30 * * * *', () => reminderJob.processEmailQueue().catch((e) => logger.error('Email queue failed', { err: e.message })), { timezone: 'Asia/Kolkata' }),
  ];
  logger.info('Scheduler started', { reminderCron: env.REMINDER_CRON });
  return tasks;
}

module.exports = { start, runAll };
