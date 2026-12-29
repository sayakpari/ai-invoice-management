'use strict';
/**
 * AI assistant orchestration (hybrid RAG).
 *
 *  1. PLAN    ai-service turns the question into a structured plan from a fixed whitelist of
 *             intents (LLM if configured, deterministic rules otherwise). The plan is re-validated here.
 *  2. EXECUTE Node runs the plan with MongoDB queries/aggregations, always filtered by the
 *             authenticated user's businessId (taken from the session — never from the plan).
 *             Exact numbers come ONLY from this step. "document_search" uses vector retrieval.
 *  3. ANSWER  ai-service phrases an answer from the computed facts + retrieved snippets and
 *             checks that every amount it mentions exists in the facts (else uses a template).
 *
 * The LLM therefore never sees other businesses' data, never decides authorization and never
 * calculates money.
 */
const mongoose = require('mongoose');
const { z } = require('zod');
const { Conversation, ChatMessage, Invoice, Payment, Vendor } = require('../models');
const AppError = require('../utils/AppError');
const aiClient = require('./aiClient');
const ragService = require('./ragService');
const aiLimits = require('./aiLimitService');
const vendorService = require('./vendorService');
const analytics = require('./analyticsService');
const { todayIST, addDays, parseDateOnly, isRealDate, toDateOnlyString } = require('../utils/dates');
const { formatINR } = require('../utils/money');
const logger = require('../utils/logger');

const INTENTS = [
  'outstanding', 'overdue_invoices', 'due_soon', 'spend_summary', 'invoice_search', 'top_vendors',
  'gst_summary', 'invoice_lookup', 'payments_summary', 'document_search', 'help', 'unsupported',
];

const dateStr = z.string().refine(isRealDate).nullish();
const planSchema = z.object({
  intent: z.enum(INTENTS),
  vendorName: z.string().max(120).nullish(),
  dateFrom: dateStr,
  dateTo: dateStr,
  minAmount: z.number().int().nonnegative().nullish(), // paise
  maxAmount: z.number().int().nonnegative().nullish(),
  invoiceNumber: z.string().max(60).nullish(),
  metric: z.enum(['invoiced', 'paid', 'outstanding']).nullish(),
  days: z.number().int().min(1).max(90).nullish(),
  limit: z.number().int().min(1).max(50).nullish(),
  searchQuery: z.string().max(300).nullish(),
});

const oid = (id) => new mongoose.Types.ObjectId(String(id));

function invoiceRow(inv, today) {
  const d = inv.data || {};
  const balance = (d.grandTotal || 0) - (inv.amountPaid || 0);
  const overdue = inv.paymentStatus !== 'paid' && d.dueDate && new Date(d.dueDate) < today;
  return {
    invoiceId: String(inv._id),
    invoiceNumber: d.invoiceNumber || null,
    vendorName: d.vendor?.name || null,
    invoiceDate: toDateOnlyString(d.invoiceDate),
    dueDate: toDateOnlyString(d.dueDate),
    grandTotal: d.grandTotal ?? null,
    balance,
    paymentStatus: overdue ? 'overdue' : inv.paymentStatus,
  };
}

const INVOICE_COLUMNS = [
  { key: 'invoiceNumber', label: 'Invoice', kind: 'text' },
  { key: 'vendorName', label: 'Vendor', kind: 'text' },
  { key: 'invoiceDate', label: 'Date', kind: 'date' },
  { key: 'dueDate', label: 'Due', kind: 'date' },
  { key: 'grandTotal', label: 'Total', kind: 'money' },
  { key: 'balance', label: 'Balance', kind: 'money' },
  { key: 'paymentStatus', label: 'Status', kind: 'text' },
];

const money = (label, paise) => ({ label, value: paise, display: formatINR(paise), kind: 'money' });
const count = (label, n) => ({ label, value: n, display: String(n), kind: 'count' });

/** Execute a validated plan against this business's data. Exported for tests. */
async function executePlan(businessId, plan, today = todayIST()) {
  const bid = oid(businessId);
  const base = { businessId: bid, status: 'verified' };
  const limit = plan.limit || 20;
  const facts = { intent: plan.intent, title: '', summary: [], rows: [], columns: INVOICE_COLUMNS, filters: {}, notes: [] };
  const from = plan.dateFrom ? parseDateOnly(plan.dateFrom) : null;
  const to = plan.dateTo ? parseDateOnly(plan.dateTo) : null;
  if (from) facts.filters.from = plan.dateFrom;
  if (to) facts.filters.to = plan.dateTo;

  // Vendor resolution is done here, against this business's vendors only.
  let vendorIds = null;
  if (plan.vendorName) {
    const matches = await vendorService.resolveByName(businessId, plan.vendorName);
    if (!matches.length) {
      facts.title = `No vendor matching "${plan.vendorName}"`;
      facts.notes.push(`No vendor named "${plan.vendorName}" was found in your verified invoices.`);
      facts.empty = true;
      return { facts, sources: [] };
    }
    vendorIds = matches.map((v) => v._id);
    facts.filters.vendor = matches.map((v) => v.name).join(', ');
  }
  const withVendor = (f) => (vendorIds ? { ...f, vendorId: { $in: vendorIds } } : f);
  const withDates = (f, field = 'data.invoiceDate') => {
    if (!from && !to) return f;
    const r = {};
    if (from) r.$gte = from;
    if (to) r.$lte = to;
    return { ...f, [field]: r };
  };
  const listInvoices = async (filter, sort = { 'data.invoiceDate': -1 }) => {
    const rows = await Invoice.find(filter).sort(sort).limit(limit).lean();
    return rows.map((r) => invoiceRow(r, today));
  };
  const sumOf = async (filter) => {
    const [r] = await Invoice.aggregate([
      { $match: filter },
      { $group: { _id: null, total: { $sum: { $ifNull: ['$data.grandTotal', 0] } }, paid: { $sum: '$amountPaid' }, n: { $sum: 1 } } },
    ]);
    return r ? { total: r.total, paid: r.paid, outstanding: r.total - r.paid, n: r.n } : { total: 0, paid: 0, outstanding: 0, n: 0 };
  };

  switch (plan.intent) {
    case 'outstanding': {
      const filter = withDates(withVendor({ ...base, paymentStatus: { $ne: 'paid' } }));
      const s = await sumOf(filter);
      facts.title = vendorIds ? `Outstanding with ${facts.filters.vendor}` : 'Outstanding balance';
      facts.summary = [money('Outstanding', s.outstanding), count('Unpaid invoices', s.n), money('Invoiced', s.total), money('Already paid', s.paid)];
      facts.rows = await listInvoices(filter, { 'data.dueDate': 1 });
      break;
    }
    case 'overdue_invoices': {
      const filter = withVendor({ ...base, paymentStatus: { $ne: 'paid' }, 'data.dueDate': { $lt: today } });
      const s = await sumOf(filter);
      facts.title = 'Overdue invoices';
      facts.summary = [count('Overdue invoices', s.n), money('Overdue amount', s.outstanding)];
      facts.rows = await listInvoices(filter, { 'data.dueDate': 1 });
      break;
    }
    case 'due_soon': {
      const start = from || today;
      const end = to || addDays(today, plan.days || 7);
      const filter = withVendor({ ...base, paymentStatus: { $ne: 'paid' }, 'data.dueDate': { $gte: start, $lte: end } });
      const s = await sumOf(filter);
      facts.title = `Payments due ${toDateOnlyString(start)} to ${toDateOnlyString(end)}`;
      facts.filters.from = toDateOnlyString(start);
      facts.filters.to = toDateOnlyString(end);
      facts.summary = [count('Invoices due', s.n), money('Amount due', s.outstanding)];
      facts.rows = await listInvoices(filter, { 'data.dueDate': 1 });
      break;
    }
    case 'spend_summary': {
      const filter = withDates(withVendor({ ...base }));
      const s = await sumOf(filter);
      facts.title = 'Spending summary';
      facts.summary = [money('Total invoiced', s.total), count('Invoices', s.n), money('Paid', s.paid), money('Outstanding', s.outstanding)];
      facts.rows = await listInvoices(filter);
      break;
    }
    case 'invoice_search': {
      let filter = withDates(withVendor({ ...base }));
      if (plan.minAmount != null || plan.maxAmount != null) {
        filter['data.grandTotal'] = {};
        if (plan.minAmount != null) {
          filter['data.grandTotal'].$gt = plan.minAmount;
          facts.filters.minAmount = formatINR(plan.minAmount);
        }
        if (plan.maxAmount != null) {
          filter['data.grandTotal'].$lt = plan.maxAmount;
          facts.filters.maxAmount = formatINR(plan.maxAmount);
        }
      }
      filter = { ...filter };
      const s = await sumOf(filter);
      facts.title = 'Matching invoices';
      facts.summary = [count('Matching invoices', s.n), money('Total value', s.total)];
      facts.rows = await listInvoices(filter, { 'data.grandTotal': -1 });
      break;
    }
    case 'invoice_lookup': {
      const num = String(plan.invoiceNumber || '').replace(/[^A-Za-z0-9]/g, '');
      if (!num) {
        facts.notes.push('No invoice number was given.');
        facts.empty = true;
        break;
      }
      const rx = new RegExp(`^${num.split('').join('[^A-Za-z0-9]*')}$`, 'i');
      const filter = { businessId: bid, 'data.invoiceNumber': rx };
      const rows = await Invoice.find(filter).limit(5).lean();
      facts.title = `Invoice ${plan.invoiceNumber}`;
      facts.rows = rows.map((r) => ({ ...invoiceRow(r, today), recordStatus: r.status }));
      facts.summary = [count('Invoices found', rows.length)];
      if (rows.some((r) => r.status !== 'verified')) facts.notes.push('Some matches are not verified yet; their figures may still change.');
      break;
    }
    case 'top_vendors': {
      const metric = plan.metric || 'invoiced';
      let rows;
      if (metric === 'paid') {
        const match = { businessId: bid };
        if (from || to) {
          match.paidOn = {};
          if (from) match.paidOn.$gte = from;
          if (to) match.paidOn.$lte = to;
        }
        const agg = await Payment.aggregate([
          { $match: match },
          { $group: { _id: '$vendorId', paid: { $sum: '$amount' }, n: { $sum: 1 } } },
          { $sort: { paid: -1 } },
          { $limit: limit },
        ]);
        const vendors = await Vendor.find({ businessId: bid, _id: { $in: agg.map((a) => a._id).filter(Boolean) } }).select('name').lean();
        const names = new Map(vendors.map((v) => [String(v._id), v.name]));
        rows = agg.map((a) => ({ vendorName: names.get(String(a._id)) || 'Unknown vendor', paid: a.paid, paymentCount: a.n }));
        facts.columns = [{ key: 'vendorName', label: 'Vendor', kind: 'text' }, { key: 'paid', label: 'Paid', kind: 'money' }, { key: 'paymentCount', label: 'Payments', kind: 'count' }];
        facts.title = 'Vendors by amount paid';
      } else {
        const v = await analytics.vendors(businessId, { limit, from, to });
        rows = (metric === 'outstanding' ? [...v].sort((a, b) => b.outstanding - a.outstanding) : v)
          .map((r) => ({ vendorName: r.vendorName, invoiced: r.invoiced, paid: r.paid, outstanding: r.outstanding, invoiceCount: r.invoiceCount }));
        facts.columns = [
          { key: 'vendorName', label: 'Vendor', kind: 'text' }, { key: 'invoiced', label: 'Invoiced', kind: 'money' },
          { key: 'paid', label: 'Paid', kind: 'money' }, { key: 'outstanding', label: 'Outstanding', kind: 'money' }, { key: 'invoiceCount', label: 'Invoices', kind: 'count' },
        ];
        facts.title = metric === 'outstanding' ? 'Vendors by outstanding balance' : 'Vendors by amount invoiced';
      }
      facts.rows = rows;
      facts.summary = [count('Vendors', rows.length)];
      break;
    }
    case 'gst_summary': {
      const g = await analytics.gstBreakdown(businessId, { from, to });
      facts.title = 'GST summary';
      facts.summary = [money('Total GST', g.totalTax), money('CGST', g.cgst), money('SGST', g.sgst), money('IGST', g.igst), money('Cess', g.cess), money('Taxable value', g.taxableValue), count('Invoices', g.invoiceCount)];
      facts.rows = [];
      facts.notes.push('GST figures are the tax amounts on your verified purchase invoices (input tax as invoiced), not an official GST return computation.');
      break;
    }
    case 'payments_summary': {
      const match = { businessId: bid };
      if (vendorIds) match.vendorId = { $in: vendorIds };
      if (from || to) {
        match.paidOn = {};
        if (from) match.paidOn.$gte = from;
        if (to) match.paidOn.$lte = to;
      }
      const [agg] = await Payment.aggregate([{ $match: match }, { $group: { _id: null, sum: { $sum: '$amount' }, n: { $sum: 1 } } }]);
      const recent = await Payment.find(match).sort({ paidOn: -1 }).limit(limit).populate({ path: 'invoiceId', select: 'data.invoiceNumber data.vendor.name' }).lean();
      facts.title = 'Payments made';
      facts.summary = [money('Total paid', agg?.sum || 0), count('Payments', agg?.n || 0)];
      facts.columns = [{ key: 'paidOn', label: 'Paid on', kind: 'date' }, { key: 'invoiceNumber', label: 'Invoice', kind: 'text' }, { key: 'vendorName', label: 'Vendor', kind: 'text' }, { key: 'amount', label: 'Amount', kind: 'money' }, { key: 'method', label: 'Method', kind: 'text' }];
      facts.rows = recent.map((p) => ({ invoiceId: String(p.invoiceId?._id || ''), paidOn: toDateOnlyString(p.paidOn), invoiceNumber: p.invoiceId?.data?.invoiceNumber || null, vendorName: p.invoiceId?.data?.vendor?.name || null, amount: p.amount, method: p.method }));
      break;
    }
    case 'document_search': {
      const { mode, results } = await ragService.search(businessId, plan.searchQuery || '', 6);
      facts.title = 'Relevant invoice documents';
      facts.retrievalMode = mode;
      facts.columns = [{ key: 'invoiceNumber', label: 'Invoice', kind: 'text' }, { key: 'vendorName', label: 'Vendor', kind: 'text' }, { key: 'invoiceDate', label: 'Date', kind: 'date' }, { key: 'score', label: 'Relevance', kind: 'number' }];
      facts.rows = results.map((r) => ({ invoiceId: String(r.invoiceId), invoiceNumber: r.invoiceNumber, vendorName: r.vendorName, invoiceDate: toDateOnlyString(r.invoiceDate), score: r.score }));
      facts.snippets = results.map((r) => ({ invoiceId: String(r.invoiceId), invoiceNumber: r.invoiceNumber, vendorName: r.vendorName, text: r.text }));
      if (mode === 'keyword') facts.notes.push('These results come from a keyword search: search by meaning was not available for these invoices.');
      break;
    }
    default:
      facts.title = plan.intent === 'help' ? 'What I can help with' : 'Unsupported question';
      facts.columns = [];
  }

  if (!facts.rows.length && !facts.summary.length) facts.empty = true;
  const seen = new Set();
  const sources = facts.rows
    .filter((r) => r.invoiceId && !seen.has(r.invoiceId) && seen.add(r.invoiceId))
    .slice(0, 10)
    .map((r) => ({
      invoiceId: r.invoiceId,
      invoiceNumber: r.invoiceNumber || null,
      vendorName: r.vendorName || null,
      invoiceDate: r.invoiceDate ? parseDateOnly(r.invoiceDate) : null,
      snippet: facts.snippets?.find((s) => s.invoiceId === r.invoiceId)?.text?.slice(0, 600),
      score: r.score,
    }));
  return { facts, sources };
}

function fallbackAnswer(facts) {
  if (facts.empty) return facts.notes[0] || 'I could not find any matching records in your verified invoices.';
  const parts = facts.summary.map((s) => `${s.label}: ${s.display}`);
  return `${facts.title}. ${parts.join('; ')}.`;
}

function serializeMessage(m) {
  return {
    id: String(m._id), role: m.role, content: m.content, intent: m.intent || null, data: m.data || null, plan: m.plan || null,
    sources: (m.sources || []).map((src) => {
      const s = typeof src.toObject === 'function' ? src.toObject() : src; // mongoose subdocs don't spread
      return { ...s, invoiceId: s.invoiceId ? String(s.invoiceId) : null };
    }),
    meta: m.meta || {}, createdAt: m.createdAt,
  };
}

async function chat(user, { conversationId, message }) {
  const started = Date.now();
  const today = todayIST();
  const limitMessage = await aiLimits.reserveChat(user);
  if (limitMessage) throw new AppError(429, 'AI_LIMIT_REACHED', limitMessage);
  let conversation;
  if (conversationId) {
    if (!mongoose.isValidObjectId(conversationId)) throw AppError.notFound('Conversation not found');
    conversation = await Conversation.findOne({ _id: conversationId, businessId: user.businessId, userId: user.id });
    if (!conversation) throw AppError.notFound('Conversation not found');
  } else {
    conversation = await Conversation.create({ businessId: user.businessId, userId: user.id, title: message.slice(0, 80) });
  }

  const history = await ChatMessage.find({ conversationId: conversation._id, businessId: user.businessId })
    .sort({ createdAt: -1 }).limit(6).select('role content').lean();
  history.reverse();

  const vendorNames = (await Vendor.find({ businessId: user.businessId }).select('name').limit(300).lean()).map((v) => v.name);
  const planRes = await aiClient.plan(message, {
    today: today.toISOString().slice(0, 10),
    vendors: vendorNames,
    history: history.map((h) => ({ role: h.role, content: h.content.slice(0, 500) })),
  });
  // Stored only after planning succeeded, so an AI-service outage leaves no orphan question.
  const userMsg = await ChatMessage.create({ businessId: user.businessId, conversationId: conversation._id, userId: user.id, role: 'user', content: message });
  const parsed = planSchema.safeParse(planRes.plan);
  const plan = parsed.success ? parsed.data : { intent: 'unsupported' };
  if (!parsed.success) logger.warn('Planner returned an invalid plan', { issues: parsed.error.issues.slice(0, 3) });

  const { facts, sources } = await executePlan(user.businessId, plan, today);

  let answer;
  try {
    answer = await aiClient.answer({
      question: message,
      today: today.toISOString().slice(0, 10),
      plan,
      facts: { ...facts, snippets: undefined },
      snippets: facts.snippets || [],
      history: history.map((h) => ({ role: h.role, content: h.content.slice(0, 500) })),
    });
  } catch (err) {
    logger.warn('Answer generation unavailable, using fallback', { err: err.message });
    answer = { answer: fallbackAnswer(facts), mode: 'template', grounded: true };
  }

  const { snippets, ...storedFacts } = facts;
  const assistantMsg = await ChatMessage.create({
    businessId: user.businessId,
    conversationId: conversation._id,
    userId: user.id,
    role: 'assistant',
    content: String(answer.answer || fallbackAnswer(facts)).slice(0, 8000),
    intent: plan.intent,
    plan,
    data: storedFacts,
    sources,
    meta: { answerMode: answer.mode, planner: planRes.planner, grounded: answer.grounded, durationMs: Date.now() - started },
  });
  conversation.lastMessageAt = new Date();
  await conversation.save();

  return {
    conversation: { id: String(conversation._id), title: conversation.title },
    userMessage: serializeMessage(userMsg),
    assistantMessage: serializeMessage(assistantMsg),
  };
}

async function listConversations(user) {
  const rows = await Conversation.find({ businessId: user.businessId, userId: user.id }).sort({ lastMessageAt: -1 }).limit(100).lean();
  return rows.map((c) => ({ id: String(c._id), title: c.title, lastMessageAt: c.lastMessageAt, createdAt: c.createdAt }));
}

async function getConversation(user, id) {
  if (!mongoose.isValidObjectId(id)) throw AppError.notFound('Conversation not found');
  const c = await Conversation.findOne({ _id: id, businessId: user.businessId, userId: user.id }).lean();
  if (!c) throw AppError.notFound('Conversation not found');
  const messages = await ChatMessage.find({ conversationId: c._id, businessId: user.businessId }).sort({ createdAt: 1 }).lean();
  return { id: String(c._id), title: c.title, lastMessageAt: c.lastMessageAt, messages: messages.map(serializeMessage) };
}

async function deleteConversation(user, id) {
  if (!mongoose.isValidObjectId(id)) throw AppError.notFound('Conversation not found');
  const c = await Conversation.findOneAndDelete({ _id: id, businessId: user.businessId, userId: user.id });
  if (!c) throw AppError.notFound('Conversation not found');
  await ChatMessage.deleteMany({ conversationId: c._id, businessId: user.businessId });
  return { deleted: true };
}

module.exports = { chat, executePlan, listConversations, getConversation, deleteConversation, planSchema, INTENTS };
