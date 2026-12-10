'use strict';
const mongoose = require('mongoose');

/** A chat thread. Private to the user who created it (and always scoped to their business). */
const conversationSchema = new mongoose.Schema(
  {
    businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, trim: true, maxlength: 120, default: 'New conversation' },
    lastMessageAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

conversationSchema.index({ businessId: 1, userId: 1, lastMessageAt: -1 });

module.exports = mongoose.model('Conversation', conversationSchema);
