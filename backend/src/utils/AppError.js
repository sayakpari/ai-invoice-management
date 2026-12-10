'use strict';

/** Operational error with an HTTP status and a stable machine-readable code. */
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static badRequest(msg, details) { return new AppError(400, 'BAD_REQUEST', msg, details); }
  static unauthorized(msg = 'Authentication required') { return new AppError(401, 'UNAUTHORIZED', msg); }
  static forbidden(msg = 'You do not have permission to perform this action') { return new AppError(403, 'FORBIDDEN', msg); }
  static notFound(msg = 'Resource not found') { return new AppError(404, 'NOT_FOUND', msg); }
  static conflict(msg, details) { return new AppError(409, 'CONFLICT', msg, details); }
  static unavailable(msg, details) { return new AppError(503, 'SERVICE_UNAVAILABLE', msg, details); }
}

module.exports = AppError;
