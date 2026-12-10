'use strict';
const mongoose = require('mongoose');

/**
 * Roles:
 *  - owner:      business owner, full access inside their business
 *  - accountant: staff, can upload/review/verify invoices and record payments
 *  - admin:      platform administrator — NOT attached to any business; sees operational
 *                metadata only (users, failures, health), never invoice contents.
 */
const ROLES = ['owner', 'accountant', 'admin'];

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 200 },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, required: true },
    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required() { return this.role !== 'admin'; },
      index: true,
    },
    isActive: { type: Boolean, default: true },
    // Incremented on password change / reset / "log out everywhere"; JWTs carry it and are
    // rejected when it no longer matches, which gives us server-side token revocation.
    tokenVersion: { type: Number, default: 0 },
    passwordReset: {
      tokenHash: { type: String, select: false },
      expiresAt: { type: Date, select: false },
    },
    notificationPrefs: {
      emailReminders: { type: Boolean, default: false }, // opt-in
    },
    lastLoginAt: Date,
  },
  { timestamps: true },
);

userSchema.index({ email: 1 }, { unique: true });

userSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id.toString(),
    name: this.name,
    email: this.email,
    role: this.role,
    businessId: this.businessId ? this.businessId.toString() : null,
    isActive: this.isActive,
    notificationPrefs: this.notificationPrefs,
    lastLoginAt: this.lastLoginAt,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model('User', userSchema);
module.exports.ROLES = ROLES;
