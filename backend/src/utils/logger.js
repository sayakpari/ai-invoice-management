'use strict';
/* Minimal structured logger. Silent in tests to keep output readable. */
const isTest = process.env.NODE_ENV === 'test';

function log(level, msg, meta) {
  if (isTest && level !== 'error') return;
  if (isTest && process.env.QUIET_TEST_ERRORS) return;
  const line = { ts: new Date().toISOString(), level, msg, ...(meta || {}) };
  // eslint-disable-next-line no-console
  (level === 'error' ? console.error : console.log)(JSON.stringify(line));
}

module.exports = {
  info: (m, meta) => log('info', m, meta),
  warn: (m, meta) => log('warn', m, meta),
  error: (m, meta) => log('error', m, meta),
};
