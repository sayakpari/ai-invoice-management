'use strict';
const dns = require('dns');
const mongoose = require('mongoose');
const env = require('./env');
const logger = require('../utils/logger');

// NoSQL-injection defence: every request part is validated by zod (primitive types only) and
// keys starting with "$" are stripped from bodies/params (middleware/security.js).
// mongoose `sanitizeFilter` is intentionally NOT enabled because it would also wrap the
// trusted operators ($expr, $lt, ...) that our own services build.
mongoose.set('strictQuery', true);

const DEFAULT_DB_NAME = 'ai_invoice';

/** Atlas's copied connection string has no database name, and MongoDB would then silently use "test". */
function connectOptions(uri) {
  const hasDbName = /^mongodb(?:\+srv)?:\/\/[^/]+\/[^?]/.test(uri);
  return { serverSelectionTimeoutMS: 10000, ...(hasDbName ? {} : { dbName: DEFAULT_DB_NAME }) };
}

async function connectDB(uri) {
  if (!uri) throw new Error('MONGODB_URI is not configured');
  if (env.dnsServers.length) dns.setServers(env.dnsServers);
  try {
    await mongoose.connect(uri, connectOptions(uri));
  } catch (err) {
    if (err.syscall === 'querySrv' && err.code === 'ECONNREFUSED') {
      throw new Error('Could not look up the MongoDB Atlas address: Node.js cannot use this computer\'s DNS settings. '
        + 'Set DNS_SERVERS=1.1.1.1,8.8.8.8 in backend/.env and start again.', { cause: err });
    }
    throw err;
  }
  logger.info('MongoDB connected');
  return mongoose.connection;
}

async function disconnectDB() {
  await mongoose.disconnect();
}

module.exports = { connectOptions, connectDB, disconnectDB };
