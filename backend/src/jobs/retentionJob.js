'use strict';
/**
 * Document retention: for businesses that set documentRetentionDays, delete the stored original
 * files of invoices older than that. Extracted financial data is kept (it is the accounting record);
 * the invoice is marked document.purgedAt so the UI can explain why no preview exists.
 */
const { Business, Invoice } = require('../models');
const storage = require('../services/storageService');
const logger = require('../utils/logger');

async function run(now = new Date()) {
  const businesses = await Business.find({ 'settings.documentRetentionDays': { $ne: null } }).select('settings').lean();
  let purged = 0;
  for (const b of businesses) {
    const cutoff = new Date(now.getTime() - b.settings.documentRetentionDays * 86400000);
    const invoices = await Invoice.find({
      businessId: b._id,
      createdAt: { $lt: cutoff },
      'document.key': { $exists: true },
      'document.purgedAt': null,
      status: { $ne: 'processing' },
    }).select('document').limit(1000);
    for (const inv of invoices) {
      try {
        await storage.remove(inv.document.provider, inv.document.key);
        await Invoice.updateOne({ _id: inv._id }, { $set: { 'document.purgedAt': now } });
        purged += 1;
      } catch (err) {
        logger.warn('Retention purge failed for document', { invoiceId: String(inv._id), err: err.message });
      }
    }
  }
  return { purged };
}

module.exports = { run };
