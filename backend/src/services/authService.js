'use strict';
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { User, Business } = require('../models');
const { signToken } = require('../middleware/auth');
const AppError = require('../utils/AppError');
const env = require('../config/env');
const emailService = require('./emailService');
const activity = require('./activityService');
const { normalizeGstin } = require('../utils/gstin');
const { isDemoEmail } = require('../utils/demo');
const logger = require('../utils/logger');

const BCRYPT_ROUNDS = env.isTest ? 4 : 12;
const RESET_TTL_MS = 60 * 60 * 1000; // 1 hour
// Pre-computed hash used to equalise timing when the email does not exist (prevents user enumeration).
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser', BCRYPT_ROUNDS);

const hashPassword = (pw) => bcrypt.hash(pw, BCRYPT_ROUNDS);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function sessionPayload(user, business) {
  return {
    token: signToken(user),
    user: user.toSafeJSON(),
    business: business ? { id: business._id.toString(), name: business.name, gstin: business.gstin || null } : null,
  };
}

/** Register a new business together with its owner account. */
async function register({ name, email, password, businessName, gstin }, ctx) {
  const existing = await User.exists({ email });
  if (existing) throw AppError.conflict('An account with this email already exists');

  const normalized = normalizeGstin(gstin) || undefined;
  const userId = new mongoose.Types.ObjectId();
  const business = await Business.create({
    name: businessName,
    gstin: normalized,
    stateCode: normalized ? normalized.slice(0, 2) : undefined,
    email,
    ownerId: userId,
  });
  let user;
  try {
    user = await User.create({
      _id: userId,
      name,
      email,
      passwordHash: await hashPassword(password),
      role: 'owner',
      businessId: business._id,
    });
  } catch (err) {
    await Business.deleteOne({ _id: business._id }); // compensate: no orphan business
    if (err.code === 11000) throw AppError.conflict('An account with this email already exists');
    throw err;
  }
  await activity.log({ user: { id: user._id, businessId: business._id }, ip: ctx?.ip }, 'auth.registered', {
    entityType: 'Business', entityId: business._id, summary: `Business "${business.name}" created`,
  });
  return sessionPayload(user, business);
}

async function login({ email, password }, ctx) {
  const user = await User.findOne({ email }).select('+passwordHash');
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) throw AppError.unauthorized('Invalid email or password');
  if (!user.isActive) throw AppError.unauthorized('This account has been disabled');

  user.lastLoginAt = new Date();
  await user.save();
  const business = user.businessId ? await Business.findById(user.businessId) : null;
  await activity.log({ user: { id: user._id, businessId: user.businessId }, ip: ctx?.ip }, 'auth.login', { entityType: 'User', entityId: user._id });
  return sessionPayload(user, business);
}

async function me(userId) {
  const user = await User.findById(userId);
  if (!user) throw AppError.unauthorized();
  const business = user.businessId ? await Business.findById(user.businessId) : null;
  return { user: user.toSafeJSON(), business: business ? { id: business._id.toString(), name: business.name, gstin: business.gstin || null } : null };
}

/**
 * Always responds the same way whether or not the email exists (no account enumeration). When email is not
 * set up it says so, again for every address. The send is not awaited: waiting, or a mail error, only
 * happens for real accounts and would give them away.
 */
async function forgotPassword({ email }) {
  const reply = env.emailConfigured ? { sent: true } : { sent: false, reason: 'EMAIL_NOT_CONFIGURED' };
  if (!env.emailConfigured && env.isProd) return reply;
  if (isDemoEmail(email)) return reply; // shared account: its password never changes
  const user = await User.findOne({ email, isActive: true });
  if (!user) return reply;
  const token = crypto.randomBytes(32).toString('hex');
  user.passwordReset = { tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TTL_MS) };
  await user.save();
  const link = `${env.FRONTEND_URL}/reset-password?token=${token}&email=${encodeURIComponent(email)}`;
  emailService.send({
    to: email,
    subject: 'Reset your AI Invoice Management password',
    text: `A password reset was requested for your account. Use this link within 1 hour:\n\n${link}\n\nIf you did not request this, you can ignore this email.`,
  }).catch((err) => logger.error('Password reset email could not be sent', { err: err.message }));
  if (!env.emailConfigured) {
    // Development convenience only: surfaces the link in the server log when SMTP is not configured.
    logger.info('Password reset link (dev, SMTP not configured)', { email, link });
  }
  return reply;
}

async function resetPassword({ email, token, password }) {
  const user = await User.findOne({ email }).select('+passwordReset.tokenHash +passwordReset.expiresAt');
  const valid = !isDemoEmail(email)
    && user?.passwordReset?.tokenHash
    && user.passwordReset.expiresAt > new Date()
    && crypto.timingSafeEqual(Buffer.from(user.passwordReset.tokenHash), Buffer.from(sha256(token)));
  if (!valid) throw AppError.badRequest('Reset link is invalid or has expired');
  user.passwordHash = await hashPassword(password);
  user.passwordReset = { tokenHash: undefined, expiresAt: undefined };
  user.tokenVersion += 1; // revoke all existing sessions
  await user.save();
  await activity.log({ user: { id: user._id, businessId: user.businessId } }, 'auth.password_reset', { entityType: 'User', entityId: user._id });
  return { reset: true };
}

async function changePassword(userId, { currentPassword, newPassword }) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw AppError.badRequest('Current password is incorrect');
  }
  user.passwordHash = await hashPassword(newPassword);
  user.tokenVersion += 1;
  await user.save();
  await activity.log({ user: { id: user._id, businessId: user.businessId } }, 'auth.password_changed', { entityType: 'User', entityId: user._id });
  return sessionPayload(user, user.businessId ? await Business.findById(user.businessId) : null);
}

/** Server-side logout: bumps tokenVersion so every issued JWT for this user stops working. */
async function logoutAll(userId, email) {
  // A demo account is shared: ending every session would sign out all the other visitors. The browser drops its token.
  if (isDemoEmail(email)) return { loggedOut: true };
  await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
  return { loggedOut: true };
}

async function verifyPassword(userId, password) {
  const user = await User.findById(userId).select('+passwordHash');
  return Boolean(user && (await bcrypt.compare(password, user.passwordHash)));
}

module.exports = { register, login, me, forgotPassword, resetPassword, changePassword, logoutAll, hashPassword, verifyPassword, sha256 };
