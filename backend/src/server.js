'use strict';
const env = require('./config/env');
const { connectDB } = require('./config/db');
const createApp = require('./app');
const scheduler = require('./jobs/scheduler');
const logger = require('./utils/logger');

async function main() {
  await connectDB(env.MONGODB_URI);
  // Build indexes declared in the schemas (idempotent). On large production collections,
  // create indexes out-of-band instead.
  const models = require('./models');
  await Promise.all(Object.values(models).map((m) => m.syncIndexes().catch((e) => logger.warn('Index sync failed', { model: m.modelName, err: e.message }))));

  // Jobs abandoned by a previous process (crash/restart) become retryable. Only jobs older than
  // PROCESSING_STALE_MS are touched, so work still running on another instance is left alone.
  try {
    const { recovered } = await require('./services/invoiceService').recoverStaleProcessing();
    if (recovered) logger.warn(`Recovered ${recovered} abandoned invoice processing job(s)`);
  } catch (err) {
    logger.error('Startup processing recovery failed', { err: err.message });
  }

  const app = createApp();
  const server = app.listen(env.PORT, () => logger.info(`API listening on :${env.PORT}`, { env: env.NODE_ENV }));
  scheduler.start();

  const shutdown = (sig) => {
    logger.info(`${sig} received, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  logger.error('Failed to start server', { err: err.message });
  process.exit(1);
});
