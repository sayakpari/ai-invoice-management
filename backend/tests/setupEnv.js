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
process.env.QUIET_TEST_ERRORS = '1';
