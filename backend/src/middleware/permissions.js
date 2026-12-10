'use strict';
const AppError = require('../utils/AppError');

/** Role → permission matrix. Single source of truth for authorization (mirrored in docs/SECURITY.md). */
const PERMISSIONS = {
  owner: [
    'business:read', 'business:update', 'business:delete',
    'team:read', 'team:manage',
    'invoice:upload', 'invoice:read', 'invoice:edit', 'invoice:verify', 'invoice:reject', 'invoice:delete',
    'vendor:read', 'vendor:update',
    'payment:read', 'payment:create', 'payment:delete',
    'analytics:read', 'ai:chat', 'notification:read', 'activity:read',
  ],
  accountant: [
    'business:read', 'team:read',
    'invoice:upload', 'invoice:read', 'invoice:edit', 'invoice:verify', 'invoice:reject',
    'vendor:read', 'vendor:update',
    'payment:read', 'payment:create',
    'analytics:read', 'ai:chat', 'notification:read',
  ],
  admin: ['admin:users', 'admin:health', 'admin:failures', 'admin:activity', 'admin:jobs'],
};

function can(role, permission) {
  return (PERMISSIONS[role] || []).includes(permission);
}

/** Require every listed permission. */
function requirePermission(...perms) {
  return (req, _res, next) => {
    if (!req.user) return next(AppError.unauthorized());
    const ok = perms.every((p) => can(req.user.role, p));
    return ok ? next() : next(AppError.forbidden());
  };
}

/** Business routes require a business-bound user (platform admins have no business data access). */
function requireBusiness(req, _res, next) {
  if (!req.user?.businessId) return next(AppError.forbidden('This endpoint requires a business account'));
  return next();
}

module.exports = { PERMISSIONS, can, requirePermission, requireBusiness };
