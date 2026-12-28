'use strict';
const os = require('os');
const path = require('path');

process.env.NODE_ENV = 'test';
// Set (empty) here so backend/.env can never supply them: tests must not see a real database address.
process.env.MONGODB_URI = '';
process.env.DNS_SERVERS = '';
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-hs256-signing';
process.env.LOCAL_STORAGE_DIR = path.join(os.tmpdir(), `ai-invoice-test-storage-${process.pid}`);
process.env.AI_SERVICE_URL = 'http://ai-service.invalid';
process.env.AI_SERVICE_KEY = 'test-internal-key';
process.env.STORAGE_DRIVER = 'local';
process.env.ENABLE_SCHEDULER = 'false';
// Out of the way of ordinary tests; aiLimits.test.js sets its own limits.
process.env.AI_READS_PER_USER_PER_MINUTE = '1000';
process.env.AI_READS_PER_BUSINESS_PER_DAY = '1000';
process.env.AI_READS_PER_DAY_TOTAL = '100000';
process.env.SMTP_HOST = '';
process.env.QUIET_TEST_ERRORS = '1';
