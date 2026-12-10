'use strict';
const rateLimit = require('express-rate-limit');
const env = require('../config/env');

/**
 * Removes keys that start with "$" or contain "." from user input (recursively).
 * Combined with zod validation (primitive types only) this blocks operator injection.
 * (mongoose `sanitizeFilter` is intentionally not enabled; see config/db.js.)
 * Express 5 makes req.query a getter, so we sanitise body and params in place only;
 * query values are validated by zod before use.
 */
function stripDangerousKeys(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 20) return obj;
  for (const key of Object.keys(obj)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete obj[key];
    } else {
      stripDangerousKeys(obj[key], depth + 1);
    }
  }
  return obj;
}

function sanitizeInput(req, _res, next) {
  if (req.body) stripDangerousKeys(req.body);
  if (req.params) stripDangerousKeys(req.params);
  next();
}

const skip = () => env.isTest && !process.env.TEST_RATE_LIMIT;

const apiLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later' } },
});

const authLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts, please try again later' } },
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many AI requests, please slow down' } },
});

module.exports = { sanitizeInput, stripDangerousKeys, apiLimiter, authLimiter, aiLimiter };
