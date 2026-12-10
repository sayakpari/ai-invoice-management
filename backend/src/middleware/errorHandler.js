'use strict';
const mongoose = require('mongoose');
const multer = require('multer');
const AppError = require('../utils/AppError');
const env = require('../config/env');
const logger = require('../utils/logger');

function notFound(req, _res, next) {
  next(AppError.notFound(`Route not found: ${req.method} ${req.path}`));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  let error = err;

  if (err instanceof multer.MulterError) {
    error = new AppError(400, 'UPLOAD_ERROR', err.code === 'LIMIT_FILE_SIZE' ? `File too large (max ${env.MAX_UPLOAD_MB} MB)` : err.message);
  } else if (err instanceof mongoose.Error.ValidationError) {
    error = new AppError(400, 'VALIDATION_ERROR', 'Data validation failed',
      Object.values(err.errors).map((e) => ({ path: e.path, message: e.message })));
  } else if (err instanceof mongoose.Error.CastError) {
    error = AppError.badRequest(`Invalid value for ${err.path}`);
  } else if (err instanceof mongoose.Error.VersionError) {
    error = AppError.conflict('This record was modified by someone else. Reload and try again.');
  } else if (err?.code === 11000) {
    error = AppError.conflict('A record with the same unique value already exists');
  } else if (err?.type === 'entity.parse.failed') {
    error = AppError.badRequest('Malformed JSON body');
  } else if (err?.type === 'entity.too.large') {
    error = new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large');
  }

  if (!(error instanceof AppError)) {
    logger.error('Unhandled error', { path: req.path, method: req.method, err: err?.message, stack: env.isProd ? undefined : err?.stack });
    error = new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  }

  const body = { error: { code: error.code, message: error.message } };
  if (error.details) body.error.details = error.details;
  // Never leak stack traces in production responses.
  if (!env.isProd && error.status === 500 && err?.stack) body.error.stack = err.stack.split('\n').slice(0, 5);
  res.status(error.status).json(body);
}

module.exports = { notFound, errorHandler };
