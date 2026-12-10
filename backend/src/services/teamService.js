'use strict';
const crypto = require('crypto');
const { User } = require('../models');
const AppError = require('../utils/AppError');
const env = require('../config/env');
const authService = require('./authService');
const emailService = require('./emailService');
const activity = require('./activityService');

const INVITE_TTL_MS = 72 * 60 * 60 * 1000;

async function list(businessId) {
  const users = await User.find({ businessId }).sort({ createdAt: 1 });
  return users.map((u) => u.toSafeJSON());
}

/**
 * Add a team member. The member sets their own password through a one-time link
 * (same mechanism as password reset). If SMTP is not configured, the link is returned
 * to the owner so they can share it through another channel.
 */
async function invite(businessId, { name, email, role }, ctx) {
  if (await User.exists({ email })) throw AppError.conflict('A user with this email already exists');
  const token = crypto.randomBytes(32).toString('hex');
  const user = await User.create({
    name,
    email,
    role,
    businessId,
    passwordHash: await authService.hashPassword(crypto.randomBytes(32).toString('hex')), // unusable until set
    passwordReset: { tokenHash: authService.sha256(token), expiresAt: new Date(Date.now() + INVITE_TTL_MS) },
  });
  const inviteUrl = `${env.FRONTEND_URL}/reset-password?token=${token}&email=${encodeURIComponent(email)}&invite=1`;
  const mail = await emailService.send({
    to: email,
    subject: `You've been invited to ${ctx?.businessName || 'a business'} on AI Invoice Intelligence`,
    text: `${ctx?.user?.name || 'Your colleague'} invited you as ${role}. Set your password within 72 hours:\n\n${inviteUrl}`,
  });
  await activity.log(ctx, 'team.invited', { entityType: 'User', entityId: user._id, summary: `${email} invited as ${role}` });
  return { user: user.toSafeJSON(), emailSent: mail.delivered, inviteUrl: mail.delivered ? undefined : inviteUrl };
}

async function update(businessId, memberId, changes, ctx) {
  const member = await User.findOne({ _id: memberId, businessId });
  if (!member) throw AppError.notFound('Team member not found');
  if (member._id.equals(ctx.user.id) && (changes.role && changes.role !== member.role || changes.isActive === false)) {
    throw AppError.badRequest('You cannot change your own role or deactivate yourself');
  }
  if (member.role === 'owner' && (changes.role === 'accountant' || changes.isActive === false)) {
    const owners = await User.countDocuments({ businessId, role: 'owner', isActive: true });
    if (owners <= 1) throw AppError.badRequest('A business must keep at least one active owner');
  }
  if (changes.role) member.role = changes.role;
  if (typeof changes.isActive === 'boolean') {
    member.isActive = changes.isActive;
    if (!changes.isActive) member.tokenVersion += 1; // kill their sessions immediately
  }
  await member.save();
  await activity.log(ctx, 'team.updated', { entityType: 'User', entityId: member._id, summary: `${member.email} updated`, meta: changes });
  return member.toSafeJSON();
}

async function remove(businessId, memberId, ctx) {
  const member = await User.findOne({ _id: memberId, businessId });
  if (!member) throw AppError.notFound('Team member not found');
  if (member._id.equals(ctx.user.id)) throw AppError.badRequest('You cannot remove yourself');
  if (member.role === 'owner') {
    const owners = await User.countDocuments({ businessId, role: 'owner', isActive: true });
    if (owners <= 1) throw AppError.badRequest('A business must keep at least one active owner');
  }
  await User.deleteOne({ _id: member._id });
  await activity.log(ctx, 'team.removed', { entityType: 'User', entityId: member._id, summary: `${member.email} removed` });
  return { removed: true };
}

async function updateOwnProfile(userId, { name, notificationPrefs }) {
  const user = await User.findById(userId);
  if (name) user.name = name;
  if (notificationPrefs && typeof notificationPrefs.emailReminders === 'boolean') {
    user.notificationPrefs.emailReminders = notificationPrefs.emailReminders;
  }
  await user.save();
  return user.toSafeJSON();
}

/** Staff can delete their own account; owners must delete the business instead (or transfer ownership). */
async function deleteOwnAccount(userId, password) {
  const user = await User.findById(userId);
  if (user.role === 'owner') throw AppError.badRequest('Owners must delete the business from Settings, or make another member owner first');
  if (!(await authService.verifyPassword(userId, password))) throw AppError.badRequest('Password is incorrect');
  await User.deleteOne({ _id: userId });
  await activity.log({ user: { id: userId, businessId: user.businessId } }, 'user.deleted_self', { entityType: 'User', entityId: userId });
  return { deleted: true };
}

module.exports = { list, invite, update, remove, updateOwnProfile, deleteOwnAccount };
