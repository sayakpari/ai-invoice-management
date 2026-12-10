'use strict';
const mongoose = require('mongoose');

const sourceSchema = new mongoose.Schema(
  {
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
    invoiceNumber: String,
    vendorName: String,
    invoiceDate: Date,
    snippet: { type: String, maxlength: 600 },
    score: Number,
  },
  { _id: false },
);

const chatMessageSchema = new mongoose.Schema(
  {
    businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true, maxlength: 8000 },
    intent: String,
    plan: mongoose.Schema.Types.Mixed, // validated query plan the answer was computed from
    data: mongoose.Schema.Types.Mixed, // structured facts (from DB) shown as a table in the UI
    sources: { type: [sourceSchema], default: [] },
    meta: {
      answerMode: { type: String, enum: ['llm', 'template', null], default: null },
      planner: { type: String, enum: ['llm', 'rules', null], default: null },
      grounded: Boolean,
      durationMs: Number,
    },
  },
  { timestamps: true },
);

chatMessageSchema.index({ businessId: 1, conversationId: 1, createdAt: 1 });

module.exports = mongoose.model('ChatMessage', chatMessageSchema);
