'use strict';
const mongoose = require('mongoose');
const logger = require('../utils/logger');

// NoSQL-injection defence: every request part is validated by zod (primitive types only) and
// keys starting with "$" are stripped from bodies/params (middleware/security.js).
// mongoose `sanitizeFilter` is intentionally NOT enabled because it would also wrap the
// trusted operators ($expr, $lt, ...) that our own services build.
mongoose.set('strictQuery', true);

async function connectDB(uri) {
  if (!uri) throw new Error('MONGODB_URI is not configured');
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  logger.info('MongoDB connected');
  return mongoose.connection;
}

async function disconnectDB() {
  await mongoose.disconnect();
}

module.exports = { connectDB, disconnectDB };
