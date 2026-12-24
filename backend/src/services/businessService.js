'use strict';
const { Business, User, Invoice, Vendor, Payment, Notification, Conversation, ChatMessage, ActivityLog, InvoiceChunk } = require('../models');
const AppError = require('../utils/AppError');
const storage = require('./storageService');
const authService = require('./authService');
const activity = require('./activityService');
const { normalizeGstin } = require('../utils/gstin');
const logger = require('../utils/logger');
const gstFiling = require('./gstFilingService');

function toProfile(b) {
  return {
    id: b._id.toString(),
    name: b.name,
    legalName: b.legalName || null,
    gstin: b.gstin || null,
    stateCode: b.stateCode || null,
    address: b.address || null,
    phone: b.phone || null,
    email: b.email || null,
    settings: {
      documentRetentionDays: b.settings?.documentRetentionDays ?? null,
      reminderEmailsEnabled: Boolean(b.settings?.reminderEmailsEnabled),
      gstFiling: gstFiling.settingsFor(b),
    },
    createdAt: b.createdAt,
  };
}

async function getProfile(businessId) {
  const b = await Business.findById(businessId);
  if (!b) throw AppError.notFound('Business not found');
  return toProfile(b);
}

async function updateProfile(businessId, input, ctx) {
  const b = await Business.findById(businessId);
  if (!b) throw AppError.notFound('Business not found');
  const { settings, ...fields } = input;
  for (const [k, v] of Object.entries(fields)) b[k] = v === '' ? undefined : v;
  if ('gstin' in input) {
    b.gstin = normalizeGstin(input.gstin) || undefined;
    b.stateCode = b.gstin ? b.gstin.slice(0, 2) : undefined;
  }
  if (settings) {
    if ('documentRetentionDays' in settings) b.settings.documentRetentionDays = settings.documentRetentionDays;
    if ('reminderEmailsEnabled' in settings) b.settings.reminderEmailsEnabled = settings.reminderEmailsEnabled;
    if (settings.gstFiling) {
      const g = settings.gstFiling;
      if ('enabled' in g) b.set('settings.gstFiling.enabled', g.enabled);
      if ('remindDaysBefore' in g) b.set('settings.gstFiling.remindDaysBefore', g.remindDaysBefore);
      if ('returns' in g) b.set('settings.gstFiling.returns', g.returns.length ? g.returns : undefined); // [] = back to defaults
    }
  }
  await b.save();
  await activity.log(ctx, 'business.updated', { entityType: 'Business', entityId: b._id, summary: 'Business profile updated' });
  return toProfile(b);
}

/**
 * Permanently delete a business and ALL of its data, including stored documents.
 * Requires the owner's password (checked here, not just in the UI).
 */
async function deleteBusiness(businessId, userId, password) {
  if (!(await authService.verifyPassword(userId, password))) throw AppError.badRequest('Password is incorrect');

  const invoices = await Invoice.find({ businessId }, { document: 1 }).lean();
  for (const inv of invoices) {
    if (inv.document?.key && !inv.document.purgedAt) {
      try {
        await storage.remove(inv.document.provider, inv.document.key);
      } catch (err) {
        logger.warn('Failed to delete stored document during account deletion', { invoiceId: inv._id, err: err.message });
      }
    }
  }
  const filter = { businessId };
  await Promise.all([
    Invoice.deleteMany(filter), Vendor.deleteMany(filter), Payment.deleteMany(filter),
    Notification.deleteMany(filter), Conversation.deleteMany(filter), ChatMessage.deleteMany(filter),
    InvoiceChunk.deleteMany(filter), ActivityLog.deleteMany(filter),
  ]);
  await User.deleteMany(filter);
  await Business.deleteOne({ _id: businessId });
  await activity.log({ user: { id: null } }, 'business.deleted', { businessId: null, entityType: 'Business', entityId: businessId, summary: `Business deleted (${invoices.length} invoices)` });
  return { deleted: true, invoicesDeleted: invoices.length };
}

module.exports = { getProfile, updateProfile, deleteBusiness, toProfile };
