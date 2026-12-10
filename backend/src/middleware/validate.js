'use strict';
const AppError = require('../utils/AppError');

/**
 * Validate req.body / req.query / req.params against zod schemas.
 * Parsed (coerced, stripped) values are placed on req.valid so controllers never touch raw input.
 */
function validate(schemas) {
  return (req, _res, next) => {
    req.valid = req.valid || {};
    for (const part of ['params', 'query', 'body']) {
      if (!schemas[part]) continue;
      const result = schemas[part].safeParse(req[part] ?? {});
      if (!result.success) {
        const details = result.error.issues.map((i) => ({ path: [part, ...i.path].join('.'), message: i.message }));
        return next(new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', details));
      }
      req.valid[part] = result.data;
    }
    return next();
  };
}

module.exports = validate;
