'use strict';
const AppError = require('../utils/AppError');
const { isDemoEmail } = require('../utils/demo');

/** Demo accounts are shared: one visitor must not lock out the others or change what they see in Settings. */
function blockDemo(req, _res, next) {
  if (!isDemoEmail(req.user?.email)) return next();
  return next(new AppError(403, 'DEMO_ACCOUNT', 'This is a shared demo account: its password, profile, business settings and team cannot be changed.'));
}

module.exports = { blockDemo };
