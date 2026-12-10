'use strict';
const { Notification } = require('../models');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');

/**
 * Create an in-app notification. With a dedupeKey the insert is idempotent: the unique
 * index {businessId, dedupeKey} makes a second insert fail, and we report created:false.
 */
async function create({ businessId, userId = null, type, title, message, invoiceId, dedupeKey, email }) {
  try {
    const doc = await Notification.create({ businessId, userId, type, title, message, invoiceId, dedupeKey, email });
    return { created: true, notification: doc };
  } catch (err) {
    if (err.code === 11000) return { created: false };
    logger.warn('Failed to create notification', { type, err: err.message });
    return { created: false, error: err.message };
  }
}

function visibleFilter(user) {
  return { businessId: user.businessId, $or: [{ userId: null }, { userId: user.id }] };
}

function serialize(n, userId) {
  return {
    id: n._id.toString(),
    type: n.type,
    title: n.title,
    message: n.message,
    invoiceId: n.invoiceId ? n.invoiceId.toString() : null,
    read: (n.readBy || []).some((u) => String(u) === String(userId)),
    email: { status: n.email?.status, attempts: n.email?.attempts, sentAt: n.email?.sentAt, lastError: n.email?.lastError },
    createdAt: n.createdAt,
  };
}

async function list(user, { page = 1, limit = 20, unreadOnly = false }) {
  const filter = visibleFilter(user);
  if (unreadOnly) filter.readBy = { $ne: user.id };
  const [items, total, unread] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ ...visibleFilter(user), readBy: { $ne: user.id } }),
  ]);
  return { items: items.map((n) => serialize(n, user.id)), pagination: { page, limit, total }, unread };
}

async function markRead(user, id) {
  const res = await Notification.findOneAndUpdate(
    { _id: id, ...visibleFilter(user) },
    { $addToSet: { readBy: user.id } },
    { new: true },
  ).lean();
  if (!res) throw AppError.notFound('Notification not found');
  return serialize(res, user.id);
}

async function markAllRead(user) {
  const res = await Notification.updateMany({ ...visibleFilter(user), readBy: { $ne: user.id } }, { $addToSet: { readBy: user.id } });
  return { updated: res.modifiedCount };
}

module.exports = { create, list, markRead, markAllRead };
