'use strict';
/**
 * Limits on AI document reading (upload and reprocess), because every read may cost money or quota.
 * The counters live in MongoDB, so a restart or a second API instance does not reset them.
 * Days are calendar days in India. A limit of 0 turns AI reading off.
 */
const { AiUsage } = require('../models');
const env = require('../config/env');
const { todayIST } = require('../utils/dates');

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

/** Add 1 to a counter unless it has reached its limit. One atomic update, so parallel uploads cannot pass it. */
async function take(key, limit, expiresAt) {
  if (limit <= 0) return false;
  const filter = { _id: key, count: { $lt: limit } };
  const update = { $inc: { count: 1 }, $setOnInsert: { expiresAt } };
  try {
    await AiUsage.updateOne(filter, update, { upsert: true });
    return true;
  } catch (err) {
    if (err.code !== 11000) throw err;
    // The counter exists: either it is full, or a parallel request created it a moment ago.
    return (await AiUsage.updateOne(filter, { $inc: { count: 1 } })).modifiedCount === 1;
  }
}

/** Reserve one AI read. Returns null when allowed, or the message to show when a limit is reached. */
async function reserve(user, now = new Date()) {
  const day = todayIST(now).toISOString().slice(0, 10);
  const nextDays = new Date(now.getTime() + 2 * DAY);
  const windows = [
    {
      key: `user:${user.id}:${Math.floor(now.getTime() / MINUTE)}`, limit: env.AI_READS_PER_USER_PER_MINUTE, expiresAt: new Date(now.getTime() + 5 * MINUTE),
      message: `AI reading limit reached: ${env.AI_READS_PER_USER_PER_MINUTE} documents a minute per person. Wait a minute, then try again.`,
    },
    {
      key: `business:${user.businessId}:${day}`, limit: env.AI_READS_PER_BUSINESS_PER_DAY, expiresAt: nextDays,
      message: `AI reading limit reached: ${env.AI_READS_PER_BUSINESS_PER_DAY} documents a day for your business. Try again tomorrow.`,
    },
    {
      key: `app:${day}`, limit: env.AI_READS_PER_DAY_TOTAL, expiresAt: nextDays,
      message: 'AI reading limit reached: the app has used all its AI reading for today. Try again tomorrow.',
    },
  ];
  const taken = [];
  for (const w of windows) {
    if (!(await take(w.key, w.limit, w.expiresAt))) {
      // Nothing will be read, so give back what the earlier windows counted.
      if (taken.length) await AiUsage.updateMany({ _id: { $in: taken } }, { $inc: { count: -1 } });
      return w.limit <= 0 ? 'AI reading is turned off on this server.' : w.message;
    }
    taken.push(w.key);
  }
  return null;
}

module.exports = { reserve };
