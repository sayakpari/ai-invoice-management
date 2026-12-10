'use strict';
/**
 * Platform administration. Deliberately exposes operational METADATA only — user accounts,
 * processing failures (file name, error, timestamps), activity events and health — never
 * invoice amounts, line items or document contents.
 */
const mongoose = require('mongoose');
const { User, Business, Invoice, ActivityLog } = require('../models');
const AppError = require('../utils/AppError');
const aiClient = require('./aiClient');
const emailService = require('./emailService');
const env = require('../config/env');
const { escapeRegex } = require('../utils/fuzzy');

async function listUsers({ q, page = 1, limit = 25 }) {
  const filter = {};
  if (q) filter.$or = [{ email: { $regex: escapeRegex(q), $options: 'i' } }, { name: { $regex: escapeRegex(q), $options: 'i' } }];
  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('businessId', 'name').lean(),
    User.countDocuments(filter),
  ]);
  return {
    items: users.map((u) => ({
      id: String(u._id), name: u.name, email: u.email, role: u.role, isActive: u.isActive,
      business: u.businessId ? { id: String(u.businessId._id), name: u.businessId.name } : null,
      lastLoginAt: u.lastLoginAt || null, createdAt: u.createdAt,
    })),
    pagination: { page, limit, total },
  };
}

async function setUserActive(adminId, userId, isActive) {
  if (!mongoose.isValidObjectId(userId)) throw AppError.notFound('User not found');
  if (String(adminId) === String(userId)) throw AppError.badRequest('You cannot change your own status');
  const update = isActive ? { $set: { isActive: true } } : { $set: { isActive: false }, $inc: { tokenVersion: 1 } };
  const u = await User.findByIdAndUpdate(userId, update, { new: true });
  if (!u) throw AppError.notFound('User not found');
  return u.toSafeJSON();
}

async function failures({ page = 1, limit = 25 }) {
  const filter = { status: 'failed' };
  const [rows, total] = await Promise.all([
    Invoice.find(filter)
      .sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit)
      .select('businessId document.originalName document.mimeType document.size extraction.error extraction.attempts extraction.processedAt createdAt')
      .populate('businessId', 'name')
      .lean(),
    Invoice.countDocuments(filter),
  ]);
  return {
    items: rows.map((r) => ({
      invoiceId: String(r._id),
      business: r.businessId ? { id: String(r.businessId._id), name: r.businessId.name } : null,
      fileName: r.document?.originalName, mimeType: r.document?.mimeType, size: r.document?.size,
      error: r.extraction?.error || null, attempts: r.extraction?.attempts || 0,
      failedAt: r.extraction?.processedAt || null, uploadedAt: r.createdAt,
    })),
    pagination: { page, limit, total },
  };
}

async function activityFeed({ page = 1, limit = 50, action }) {
  const filter = action ? { action } : {};
  const rows = await ActivityLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
    .populate('userId', 'email').populate('businessId', 'name').lean();
  return rows.map((a) => ({
    id: String(a._id), action: a.action, summary: a.summary || null, entityType: a.entityType || null,
    user: a.userId?.email || null, business: a.businessId?.name || null, ip: a.ip || null, createdAt: a.createdAt,
  }));
}

async function health() {
  const dbState = ['disconnected', 'connected', 'connecting', 'disconnecting'][mongoose.connection.readyState] || 'unknown';
  let ai;
  try {
    ai = { reachable: true, ...(await aiClient.health()) };
  } catch (err) {
    ai = { reachable: false, error: err.message };
  }
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const [users, businesses, invoices, failed24h, processing] = await Promise.all([
    User.countDocuments(), Business.countDocuments(), Invoice.countDocuments(),
    Invoice.countDocuments({ status: 'failed', updatedAt: { $gte: since } }),
    Invoice.countDocuments({ status: 'processing' }),
  ]);
  return {
    api: { status: 'ok', uptimeSeconds: Math.round(process.uptime()), nodeVersion: process.version, env: env.NODE_ENV },
    database: { status: dbState },
    aiService: ai,
    integrations: { email: emailService.isConfigured(), storage: env.STORAGE_DRIVER, vectorSearch: env.VECTOR_SEARCH_MODE },
    counts: { users, businesses, invoices, failedLast24h: failed24h, processing },
  };
}

module.exports = { listUsers, setUserActive, failures, activityFeed, health };
