'use strict';
/**
 * Create (or promote) a platform administrator.
 * Usage: ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='...' ADMIN_NAME='Ops' npm run create-admin
 * Credentials come from env vars so they never land in shell history files or the repo.
 */
const env = require('../src/config/env');
const { connectDB, disconnectDB } = require('../src/config/db');
const { User } = require('../src/models');
const { hashPassword } = require('../src/services/authService');

async function main() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!email || password.length < 12) {
    console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD (min 12 characters).');
    process.exit(1);
  }
  await connectDB(env.MONGODB_URI);
  const existing = await User.findOne({ email });
  if (existing && existing.role !== 'admin') {
    console.error('A business user already uses this email; choose a different admin email.');
    process.exit(1);
  }
  await User.findOneAndUpdate(
    { email },
    { $set: { name: process.env.ADMIN_NAME || 'Platform Admin', role: 'admin', passwordHash: await hashPassword(password), isActive: true }, $inc: { tokenVersion: 1 } },
    { upsert: true },
  );
  console.log(`Admin account ready: ${email}`);
  await disconnectDB();
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
