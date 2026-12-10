'use strict';
const { ActivityLog } = require('../models');
const logger = require('../utils/logger');

/**
 * Write an audit entry. Failures are logged, never thrown: auditing must not break the request.
 * @param {object} ctx  { user?: {id,businessId}, ip? }
 */
async function log(ctx, action, { entityType, entityId, summary, meta, businessId } = {}) {
  try {
    await ActivityLog.create({
      businessId: businessId ?? ctx?.user?.businessId ?? null,
      userId: ctx?.user?.id ?? null,
      action,
      entityType,
      entityId,
      summary,
      meta,
      ip: ctx?.ip,
    });
  } catch (err) {
    logger.warn('Failed to write activity log', { action, err: err.message });
  }
}

function ctxFromReq(req) {
  return { user: req.user, ip: req.ip };
}

async function listForBusiness(businessId, { limit = 20 } = {}) {
  return ActivityLog.find({ businessId })
    .sort({ createdAt: -1 })
    .limit(Math.min(limit, 100))
    .populate('userId', 'name')
    .lean();
}

module.exports = { log, ctxFromReq, listForBusiness };
