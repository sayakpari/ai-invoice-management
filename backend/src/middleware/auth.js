'use strict';
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { User } = require('../models');
const AppError = require('../utils/AppError');

function signToken(user) {
  return jwt.sign(
    { sub: user._id.toString(), tv: user.tokenVersion || 0 },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN, algorithm: 'HS256' },
  );
}

/**
 * Authenticates the Bearer token, then re-loads the user from the database on every request.
 * Identity, role and businessId come ONLY from the database record — never from the request body,
 * query string or JWT claims beyond the user id — so a client cannot claim another business.
 */
async function authenticate(req, _res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(AppError.unauthorized());

  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return next(AppError.unauthorized('Invalid or expired token'));
  }

  const user = await User.findById(payload.sub);
  if (!user || !user.isActive) return next(AppError.unauthorized('Account not found or disabled'));
  if ((user.tokenVersion || 0) !== payload.tv) return next(AppError.unauthorized('Session has been revoked; please log in again'));

  req.user = {
    id: user._id,
    role: user.role,
    businessId: user.businessId || null,
    email: user.email,
    name: user.name,
    doc: user,
  };
  return next();
}

module.exports = { authenticate, signToken };
