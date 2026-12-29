'use strict';
/**
 * Invoice lifecycle:
 *
 *   upload ──► uploaded ──► processing ──► review_required ──► verified
 *                               │                 │
 *                               ▼                 ▼
 *                             failed ──(retry)──► rejected
 *
 * AI output is stored twice: extraction.raw (immutable original) and data (current, editable).
 * Only a human "verify" turns an invoice into a financial record that counts in payments,
 * analytics and the AI assistant.
 */
const mongoose = require('mongoose');
const { Invoice, Payment, Business, Notification } = require('../models');
const AppError = require('../utils/AppError');
const storage = require('./storageService');
const aiClient = require('./aiClient');
const activity = require('./activityService');
const notifications = require('./notificationService');
const vendorService = require('./vendorService');
const duplicateService = require('./duplicateService');
const ragService = require('./ragService');
const aiLimits = require('./aiLimitService');
const logger = require('../utils/logger');
const { fromWire, toWire, diffFields } = require('../utils/invoiceData');
const { todayIST, parseDateOnly } = require('../utils/dates');
const { escapeRegex } = require('../utils/fuzzy');
const { formatINR } = require('../utils/money');
const env = require('../config/env');
const { isDemoEmail } = require('../utils/demo');

// Background work runs in-process (fire-and-forget). Tests flip this to await it deterministically.
const runtime = { inline: false };

function paymentStatusFor(total, paid) {
  if (total != null && total > 0 && paid >= total) return 'paid';
  if (paid > 0) return 'partially_paid';
  return 'unpaid';
}

function isOverdue(inv, today = todayIST()) {
  return inv.status === 'verified'
    && inv.paymentStatus !== 'paid'
    && inv.data?.dueDate
    && new Date(inv.data.dueDate) < today;
}

function serializeSummary(inv) {
  const d = inv.data || {};
  const balance = d.grandTotal == null ? null : d.grandTotal - (inv.amountPaid || 0);
  return {
    id: inv._id.toString(),
    status: inv.status,
    invoiceNumber: d.invoiceNumber || null,
    vendorName: d.vendor?.name || null,
    vendorGstin: d.vendor?.gstin || null,
    vendorId: inv.vendorId ? inv.vendorId.toString() : null,
    invoiceDate: d.invoiceDate || null,
    dueDate: d.dueDate || null,
    grandTotal: d.grandTotal ?? null,
    amountPaid: inv.amountPaid || 0,
    balance,
    paymentStatus: inv.status === 'verified' ? (isOverdue(inv) ? 'overdue' : inv.paymentStatus) : null,
    validationStatus: inv.validation?.status || 'pending',
    duplicateStatus: inv.duplicate?.status || 'none',
    confidence: inv.extraction?.confidence ?? null,
    processingError: inv.status === 'failed' ? inv.extraction?.error || null : null,
    document: inv.document ? { originalName: inv.document.originalName, mimeType: inv.document.mimeType, size: inv.document.size, available: Boolean(inv.document.key && !inv.document.purgedAt) } : null,
    createdAt: inv.createdAt,
    updatedAt: inv.updatedAt,
  };
}

function serializeDetail(inv, payments = []) {
  const ex = inv.extraction || {};
  return {
    ...serializeSummary(inv),
    version: inv.__v,
    data: toWire(inv.data),
    extraction: {
      method: ex.method || null,
      model: ex.model || null,
      confidence: ex.confidence ?? null,
      fieldConfidence: Object.fromEntries((ex.fieldConfidence || []).map((f) => [f.field, f.confidence])),
      uncertainFields: ex.uncertainFields || [],
      warnings: ex.warnings || [],
      raw: ex.raw ? toWire(ex.raw) : null,
      attempts: ex.attempts || 0,
      durationMs: ex.durationMs ?? null,
      error: ex.error || null,
      processedAt: ex.processedAt || null,
    },
    correctedFields: inv.correctedFields || [],
    validation: { status: inv.validation?.status || 'pending', issues: inv.validation?.issues || [], checkedAt: inv.validation?.checkedAt || null },
    duplicate: {
      status: inv.duplicate?.status || 'none',
      candidates: (inv.duplicate?.candidates || []).map((c) => ({ ...c.toObject?.() ?? c, invoiceId: String(c.invoiceId) })),
      acknowledgedAt: inv.duplicate?.acknowledgedAt || null,
    },
    verifiedAt: inv.verifiedAt || null,
    rejectedReason: inv.rejectedReason || null,
    notes: inv.notes || null,
    payments: payments.map((p) => ({
      id: p._id.toString(), amount: p.amount, paidOn: p.paidOn, method: p.method, reference: p.reference || null, notes: p.notes || null, createdAt: p.createdAt,
    })),
  };
}

async function findScoped(businessId, id, projection) {
  if (!mongoose.isValidObjectId(id)) throw AppError.notFound('Invoice not found');
  const q = Invoice.findOne({ _id: id, businessId });
  if (projection) q.select(projection);
  const inv = await q;
  if (!inv) throw AppError.notFound('Invoice not found'); // same response for "other business" — no existence leak
  return inv;
}

async function runValidation(inv, { waitForWake = false } = {}) {
  const business = await Business.findById(inv.businessId).lean();
  try {
    const res = await aiClient.validate(toWire(inv.data), {
      businessGstin: business?.gstin || null,
      today: todayIST().toISOString().slice(0, 10),
    }, { waitForWake });
    inv.validation = { status: res.status, issues: res.issues || [], checkedAt: new Date() };
  } catch (err) {
    logger.warn('GST validation unavailable', { invoiceId: String(inv._id), err: err.message });
    inv.validation = { status: 'unavailable', issues: [], checkedAt: new Date() };
  }
}

const gstErrors = (inv) => (inv.validation?.issues || []).filter((i) => i.severity === 'error');
const issueKey = (i) => `${i.code}|${i.field}|${i.message}`;
const gstUnavailable = () => new AppError(409, 'VALIDATION_UNAVAILABLE', 'The GST check could not run because the AI service did not answer. Try again in a minute, or confirm to continue without a GST check.');

function background(fn, label) {
  const p = Promise.resolve().then(fn).catch((err) => logger.error(`${label} failed`, { err: err.message }));
  return runtime.inline ? p : undefined;
}

// ------------------------------------------------------------------ upload & processing

async function upload(user, file, ctx) {
  // Over a limit the file is still stored: the user can type the details in, or have it read later.
  const limitMessage = await aiLimits.reserve(user);
  // Demo visitors: refuse instead, so strangers cannot fill the file storage either.
  if (limitMessage && isDemoEmail(user.email)) throw new AppError(429, 'AI_LIMIT_REACHED', limitMessage);
  const sha256 = storage.sha256(file.buffer);
  const stored = await storage.save(file.buffer, { businessId: user.businessId.toString(), mimeType: file.detectedMime });
  let invoice;
  try {
    invoice = await Invoice.create({
      businessId: user.businessId,
      uploadedBy: user.id,
      status: limitMessage ? 'failed' : 'uploaded',
      ...(limitMessage ? { extraction: { error: limitMessage } } : {}),
      document: { provider: stored.provider, key: stored.key, originalName: file.safeName, mimeType: file.detectedMime, size: file.size, sha256 },
    });
  } catch (err) {
    // No record points at the stored file, so nothing could ever serve or delete it: remove it now.
    try {
      await storage.remove(stored.provider, stored.key);
    } catch (cleanupErr) {
      logger.error('Orphaned document could not be deleted', { provider: stored.provider, key: stored.key, err: cleanupErr.message });
    }
    throw err;
  }
  await activity.log(ctx, 'invoice.uploaded', { entityType: 'Invoice', entityId: invoice._id, summary: `Uploaded ${file.safeName}` });
  if (!limitMessage) await background(() => processInvoice(invoice._id), 'Invoice processing');
  const fresh = await Invoice.findById(invoice._id);
  return serializeSummary(fresh);
}

// ------------------------------------------------------------------ abandoned-job detection
//
// Processing runs inside the API process. If that process dies mid-job, nothing is left to move the
// invoice out of "processing". A "processing" status alone cannot tell a dead job from a live one
// (another instance may be running it during a deploy), so a job is only considered ABANDONED when it
// started longer ago than PROCESSING_STALE_MS — which config guarantees is longer than any live job can run.

const staleCutoff = (staleMs = env.PROCESSING_STALE_MS, now = new Date()) => new Date(now.getTime() - staleMs);

/** Conditions for a "processing" invoice whose job is abandoned (shared by the claim and isAbandoned). */
const staleProcessingClauses = (cutoff) => [
  // Started processing long ago and never finished.
  { status: 'processing', 'extraction.startedAt': { $lt: cutoff } },
  // Defensive: "processing" without a start time (cannot be produced by current code).
  { status: 'processing', 'extraction.startedAt': null, updatedAt: { $lt: cutoff } },
];

/** Filter matching invoices whose processing job is abandoned. */
function abandonedFilter(cutoff) {
  return {
    $or: [
      ...staleProcessingClauses(cutoff),
      // Stored, but processing never started (the claim normally happens immediately after upload).
      { status: 'uploaded', createdAt: { $lt: cutoff } },
    ],
  };
}

const isAbandoned = (inv, cutoff = staleCutoff()) => (inv.status === 'processing'
  && (inv.extraction?.startedAt ? inv.extraction.startedAt < cutoff : inv.updatedAt < cutoff));

/**
 * Run AI extraction + validation + duplicate detection.
 *
 * Concurrency safety:
 *  - The claim is ONE atomic conditional update, so two callers can never both start a job.
 *  - Each claim increments extraction.attempts (this job's "ticket") and the document version.
 *    A worker that was declared abandoned but is in fact still alive ("zombie") therefore cannot
 *    write its late result: its save fails the version check, and its failure write is
 *    conditional on its own ticket.
 */
async function processInvoice(invoiceId) {
  const startedAt = new Date();
  const inv = await Invoice.findOneAndUpdate(
    {
      _id: invoiceId,
      $or: [
        { status: { $in: ['uploaded', 'failed', 'review_required'] } },
        ...staleProcessingClauses(staleCutoff(undefined, startedAt)),
      ],
    },
    { $set: { status: 'processing', 'extraction.startedAt': startedAt, 'extraction.error': null }, $inc: { 'extraction.attempts': 1, __v: 1 } },
    { new: true },
  );
  if (!inv) return null; // a live job is already running, or the invoice is verified/rejected
  const attempt = inv.extraction.attempts;

  try {
    if (!inv.document?.key || inv.document.purgedAt) throw new AppError(400, 'DOCUMENT_UNAVAILABLE', 'The original document is no longer stored');
    const buffer = await storage.read(inv.document.provider, inv.document.key);
    const result = await aiClient.extract(buffer, inv.document.mimeType, inv.document.originalName);

    const data = fromWire(result.invoice || {});
    inv.set('extraction.method', result.method);
    inv.set('extraction.model', result.model || null);
    inv.set('extraction.confidence', typeof result.confidence === 'number' ? result.confidence : null);
    inv.set('extraction.fieldConfidence', Object.entries(result.fieldConfidence || {})
      .filter(([, c]) => typeof c === 'number' && c >= 0 && c <= 1)
      .slice(0, 100)
      .map(([field, confidence]) => ({ field: String(field).slice(0, 80), confidence })));
    inv.set('extraction.uncertainFields', (result.uncertainFields || []).slice(0, 100));
    inv.set('extraction.warnings', (result.warnings || []).slice(0, 50).map(String));
    inv.set('extraction.raw', data);
    inv.set('extraction.documentText', (result.documentText || '').slice(0, 200000));
    inv.set('extraction.durationMs', Date.now() - startedAt.getTime());
    inv.set('extraction.processedAt', new Date());
    inv.data = data;
    inv.correctedFields = [];

    await runValidation(inv);
    inv.duplicate = await duplicateService.findDuplicates(inv);
    inv.status = 'review_required';
    await inv.save();

    if (inv.duplicate.status !== 'none') {
      await notifications.create({
        businessId: inv.businessId, type: 'duplicate_detected', invoiceId: inv._id,
        title: `${inv.duplicate.status === 'exact' ? 'Duplicate' : 'Possible duplicate'} invoice detected`,
        message: `${data.invoiceNumber || inv.document.originalName} may duplicate ${inv.duplicate.candidates[0]?.invoiceNumber || 'an existing invoice'}. Review before verifying.`,
      });
    }
    return inv;
  } catch (err) {
    if (err instanceof mongoose.Error.VersionError) {
      // This job was declared abandoned and the invoice has moved on (recovered and/or retried).
      logger.warn('Discarded result of an abandoned processing attempt', { invoiceId: String(invoiceId), attempt });
      return null;
    }
    const message = err instanceof AppError ? err.message : 'Unexpected processing error';
    logger.warn('Invoice processing failed', { invoiceId: String(invoiceId), err: err.message });
    // Even an unread document can be compared by its file, so the same file uploaded twice still gives a warning.
    const duplicate = await duplicateService.findDuplicates(inv).catch(() => null);
    // Only the attempt that still owns the job may mark it failed.
    const res = await Invoice.updateOne(
      { _id: invoiceId, status: 'processing', 'extraction.attempts': attempt },
      {
        $set: {
          status: 'failed', 'extraction.error': message, 'extraction.processedAt': new Date(), 'extraction.durationMs': Date.now() - startedAt.getTime(),
          ...(duplicate && { duplicate }),
        },
        $inc: { __v: 1 },
      },
    );
    if (res.modifiedCount === 0) {
      logger.warn('Discarded failure of an abandoned processing attempt', { invoiceId: String(invoiceId), attempt });
      return null;
    }
    await notifications.create({
      businessId: inv.businessId, type: 'processing_failed', invoiceId: inv._id,
      title: 'Invoice processing failed',
      message: `${inv.document?.originalName || 'An invoice'} could not be processed: ${message}. You can retry or enter the details manually.`,
    });
    return null;
  }
}

/**
 * Mark abandoned jobs (see abandonedFilter) as failed so users can retry, edit manually or delete them.
 * Runs at server start, periodically from the scheduler, and from POST /api/admin/jobs/run.
 * It never calls the AI service itself: retrying is a user decision (AI calls may cost money).
 * Each invoice is updated with the same condition atomically, so concurrent runs (or several API
 * instances) recover — and notify — each invoice at most once.
 */
async function recoverStaleProcessing({ staleMs = env.PROCESSING_STALE_MS, now = new Date() } = {}) {
  const filter = abandonedFilter(staleCutoff(staleMs, now));
  const candidates = await Invoice.find(filter).select('_id businessId status document.originalName').limit(500).lean();
  let recovered = 0;
  for (const c of candidates) {
    const neverStarted = c.status === 'uploaded';
    const message = neverStarted
      ? 'Processing did not start (the server restarted). Retry or enter the details manually.'
      : 'Processing was interrupted (the server restarted or the job stopped responding). Retry or enter the details manually.';
    const res = await Invoice.updateOne(
      { _id: c._id, ...filter },
      { $set: { status: 'failed', 'extraction.error': message, 'extraction.processedAt': now }, $inc: { __v: 1 } },
    );
    if (res.modifiedCount === 0) continue; // finished, retried or recovered by someone else meanwhile
    recovered += 1;
    logger.warn('Recovered abandoned invoice processing', { invoiceId: String(c._id), previousStatus: c.status });
    await notifications.create({
      businessId: c.businessId, type: 'processing_failed', invoiceId: c._id,
      title: 'Invoice processing interrupted',
      message: `${c.document?.originalName || 'An invoice'}: ${message}`,
    });
  }
  return { recovered };
}

async function reprocess(user, id, ctx) {
  const inv = await findScoped(user.businessId, id);
  if (inv.status === 'processing' && !isAbandoned(inv)) {
    throw AppError.conflict('This invoice is still being processed. Try again in a few minutes.');
  }
  if (!['failed', 'review_required', 'uploaded', 'processing'].includes(inv.status)) {
    throw AppError.badRequest(`An invoice in status "${inv.status}" cannot be reprocessed`);
  }
  if (!inv.document?.key || inv.document.purgedAt) throw AppError.badRequest('The original document is no longer stored');
  const limitMessage = await aiLimits.reserve(user);
  if (limitMessage) throw new AppError(429, 'AI_LIMIT_REACHED', `${limitMessage} You can still type the details in by hand.`);
  await activity.log(ctx, 'invoice.reprocessed', { entityType: 'Invoice', entityId: inv._id });
  await background(() => processInvoice(inv._id), 'Invoice reprocessing');
  return serializeSummary(await Invoice.findById(inv._id));
}

// ------------------------------------------------------------------ queries

const SORTS = {
  invoiceDate: 'data.invoiceDate', dueDate: 'data.dueDate', grandTotal: 'data.grandTotal', createdAt: 'createdAt', vendorName: 'data.vendor.name',
};

function buildListFilter(businessId, q) {
  const filter = { businessId };
  const today = todayIST();
  if (q.status) filter.status = q.status;
  if (q.vendorId) filter.vendorId = q.vendorId;
  if (q.paymentStatus) {
    filter.status = 'verified';
    if (q.paymentStatus === 'overdue') {
      filter.paymentStatus = { $ne: 'paid' };
      filter['data.dueDate'] = { $lt: today };
    } else {
      filter.paymentStatus = q.paymentStatus;
    }
  }
  if (q.search) {
    const rx = { $regex: escapeRegex(q.search), $options: 'i' };
    filter.$or = [{ 'data.invoiceNumber': rx }, { 'data.vendor.name': rx }, { 'data.vendor.gstin': rx }, { 'document.originalName': rx }];
  }
  if (q.dateFrom || q.dateTo) {
    filter['data.invoiceDate'] = {};
    if (q.dateFrom) filter['data.invoiceDate'].$gte = parseDateOnly(q.dateFrom);
    if (q.dateTo) filter['data.invoiceDate'].$lte = parseDateOnly(q.dateTo);
  }
  if (q.minAmount != null || q.maxAmount != null) {
    filter['data.grandTotal'] = {};
    if (q.minAmount != null) filter['data.grandTotal'].$gte = q.minAmount;
    if (q.maxAmount != null) filter['data.grandTotal'].$lte = q.maxAmount;
  }
  return filter;
}

async function list(user, q) {
  const filter = buildListFilter(user.businessId, q);
  const sortKey = (q.sort || '-createdAt').replace(/^-/, '');
  const dir = (q.sort || '-createdAt').startsWith('-') ? -1 : 1;
  const sort = { [SORTS[sortKey] || 'createdAt']: dir, _id: dir };
  const [items, total] = await Promise.all([
    Invoice.find(filter).sort(sort).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    Invoice.countDocuments(filter),
  ]);
  return { items: items.map(serializeSummary), pagination: { page: q.page, limit: q.limit, total, pages: Math.ceil(total / q.limit) } };
}

async function get(user, id) {
  const inv = await findScoped(user.businessId, id);
  const payments = await Payment.find({ businessId: user.businessId, invoiceId: inv._id }).sort({ paidOn: -1 }).lean();
  return serializeDetail(inv, payments);
}

async function getDocument(user, id) {
  const inv = await findScoped(user.businessId, id);
  if (!inv.document?.key || inv.document.purgedAt) throw AppError.notFound('Document is no longer stored (retention policy)');
  const buffer = await storage.read(inv.document.provider, inv.document.key);
  return { buffer, mimeType: inv.document.mimeType, filename: inv.document.originalName };
}

// ------------------------------------------------------------------ edits & review workflow

function mergeData(current, patch) {
  const merged = { ...current, ...patch };
  merged.vendor = { ...current.vendor, ...(patch.vendor || {}) };
  merged.customer = { ...current.customer, ...(patch.customer || {}) };
  if (!patch.items) merged.items = current.items;
  return merged;
}

async function update(user, id, input, ctx) {
  const inv = await findScoped(user.businessId, id);
  if (['processing', 'uploaded'].includes(inv.status)) throw AppError.conflict('Invoice is still being processed');
  if (inv.status === 'rejected') throw AppError.badRequest('Rejected invoices cannot be edited');
  if (input.version !== undefined && input.version !== inv.__v) {
    throw AppError.conflict('This invoice was modified by someone else. Reload and try again.');
  }

  let accepted = null; // GST problems the user confirmed while changing a verified invoice
  if (input.data) {
    const newData = fromWire(mergeData(toWire(inv.data), input.data));
    const mustCover = (paid) => {
      if (newData.grandTotal < paid) throw AppError.badRequest(`Grand total cannot be less than the amount already paid (${formatINR(paid)})`);
    };
    if (inv.status === 'verified') {
      if (newData.grandTotal == null || newData.grandTotal <= 0) throw AppError.badRequest('A verified invoice must keep a positive grand total');
      mustCover(inv.amountPaid);
    }
    inv.data = newData;
    inv.correctedFields = inv.extraction?.raw ? diffFields(toWire(inv.extraction.raw), toWire(newData)) : ['manual_entry'];
    if (inv.status === 'failed') {
      inv.status = 'review_required'; // user entered the data manually after a failed extraction
      if (!inv.extraction?.method) inv.set('extraction.method', 'manual');
    }
    const wasVerified = inv.status === 'verified';
    const before = new Set(gstErrors(inv).map(issueKey));
    await runValidation(inv, { waitForWake: wasVerified && !input.acknowledgeUnavailable });
    if (wasVerified) {
      // A verified invoice already counts in totals, so nothing is saved until new GST problems are confirmed.
      const unavailable = inv.validation.status === 'unavailable';
      const errors = gstErrors(inv).filter((i) => !before.has(issueKey(i)));
      if (unavailable && !input.acknowledgeUnavailable) throw gstUnavailable();
      if (errors.length && !input.acknowledgeValidation) {
        throw new AppError(409, 'VALIDATION_WARNING', 'These changes cause GST errors on a verified invoice. Correct them or confirm to save anyway.', errors);
      }
      if (unavailable) accepted = { summary: 'saved without a GST check', meta: { acknowledgedUnavailable: true } };
      else if (errors.length) {
        accepted = {
          summary: `saved with ${errors.length} GST error${errors.length > 1 ? 's' : ''} confirmed (${errors.map((i) => i.code).join(', ')})`,
          meta: { acknowledgedValidation: true, gstErrors: errors.slice(0, 20).map((i) => ({ code: i.code, message: i.message })) },
        };
      }
    }
    const dup = await duplicateService.findDuplicates(inv);
    inv.duplicate = { ...dup, acknowledgedBy: inv.duplicate?.acknowledgedBy, acknowledgedAt: inv.duplicate?.acknowledgedAt };
    if (wasVerified) {
      // The GST check may have waited over a minute: a payment recorded meanwhile must count.
      const { amountPaid = 0 } = (await Invoice.findById(inv._id).select('amountPaid').lean()) || {};
      mustCover(amountPaid);
      inv.paymentStatus = paymentStatusFor(newData.grandTotal, amountPaid);
      const vendor = await vendorService.upsertFromInvoiceData(user.businessId, newData.vendor);
      inv.vendorId = vendor?._id || null;
    }
  }
  if (input.notes !== undefined) inv.notes = input.notes || undefined;
  inv.increment(); // bump version so concurrent editors get a conflict
  await inv.save();
  await activity.log(ctx, 'invoice.updated', { entityType: 'Invoice', entityId: inv._id, summary: `${`Edited invoice ${inv.data.invoiceNumber || ''}`.trim()}${accepted ? `: ${accepted.summary}` : ''}`.slice(0, 300), meta: { fields: inv.correctedFields.slice(0, 30), ...accepted?.meta } });
  if (inv.status === 'verified') await background(() => ragService.indexInvoice(inv._id), 'RAG re-index');
  return get(user, inv._id);
}

const REQUIRED_FOR_VERIFY = [
  ['vendor.name', (d) => d.vendor?.name],
  ['invoiceNumber', (d) => d.invoiceNumber],
  ['invoiceDate', (d) => d.invoiceDate],
  ['grandTotal', (d) => d.grandTotal != null && d.grandTotal > 0],
];

async function verify(user, id, opts, ctx) {
  const inv = await findScoped(user.businessId, id);
  if (inv.status !== 'review_required') throw AppError.badRequest(`Only invoices awaiting review can be verified (current status: ${inv.status})`);
  if (opts.version !== undefined && opts.version !== inv.__v) throw AppError.conflict('This invoice was modified by someone else. Reload and try again.');

  const missing = REQUIRED_FOR_VERIFY.filter(([, ok]) => !ok(inv.data)).map(([f]) => f);
  if (missing.length) throw new AppError(400, 'MISSING_REQUIRED_FIELDS', `Fill in required fields before verifying: ${missing.join(', ')}`, missing);

  // The GST check did not run earlier (AI service asleep or down): run it now, waiting for it to wake up.
  // Someone who already confirmed "without a GST check" does not wait again, but errors found now still count.
  if (['unavailable', 'pending'].includes(inv.validation?.status || 'pending')) {
    await runValidation(inv, { waitForWake: !opts.acknowledgeUnavailable });
  }

  // Re-check duplicates at verify time: another invoice may have been verified since extraction.
  const dup = await duplicateService.findDuplicates(inv);
  inv.duplicate = { ...dup, acknowledgedBy: inv.duplicate?.acknowledgedBy, acknowledgedAt: inv.duplicate?.acknowledgedAt };
  if (dup.status !== 'none' && !opts.acknowledgeDuplicate) {
    await inv.save();
    throw new AppError(409, 'DUPLICATE_WARNING', `This invoice looks like ${dup.status === 'exact' ? 'a duplicate' : 'a possible duplicate'} of an existing invoice. Confirm to verify anyway.`, dup.candidates);
  }
  const unchecked = inv.validation.status === 'unavailable';
  if (unchecked && !opts.acknowledgeUnavailable) {
    await inv.save();
    throw gstUnavailable();
  }
  if (inv.validation.status === 'errors' && !opts.acknowledgeValidation) {
    await inv.save();
    throw new AppError(409, 'VALIDATION_WARNING', 'GST validation found errors. Correct them or confirm to verify anyway.', inv.validation.issues.filter((i) => i.severity === 'error'));
  }

  const vendor = await vendorService.upsertFromInvoiceData(user.businessId, inv.data.vendor);
  inv.vendorId = vendor?._id || null;
  if (dup.status !== 'none') {
    inv.duplicate.acknowledgedBy = user.id;
    inv.duplicate.acknowledgedAt = new Date();
  }
  inv.status = 'verified';
  inv.verifiedBy = user.id;
  inv.verifiedAt = new Date();
  inv.paymentStatus = paymentStatusFor(inv.data.grandTotal, inv.amountPaid);
  inv.increment();
  await inv.save();
  await activity.log(ctx, 'invoice.verified', {
    entityType: 'Invoice', entityId: inv._id,
    summary: `Verified ${inv.data.invoiceNumber} from ${inv.data.vendor?.name} (${formatINR(inv.data.grandTotal)})${unchecked ? ' without a GST check' : ''}`,
    meta: { acknowledgedDuplicate: dup.status !== 'none', acknowledgedValidation: inv.validation.status === 'errors', acknowledgedUnavailable: unchecked },
  });
  await background(() => ragService.indexInvoice(inv._id), 'RAG indexing');
  return get(user, inv._id);
}

async function reject(user, id, { reason }, ctx) {
  const inv = await findScoped(user.businessId, id);
  if (!['review_required', 'failed', 'uploaded'].includes(inv.status)) {
    throw AppError.badRequest(`An invoice in status "${inv.status}" cannot be rejected`);
  }
  inv.status = 'rejected';
  inv.rejectedReason = reason || undefined;
  inv.increment();
  await inv.save();
  await ragService.removeInvoice(user.businessId, inv._id);
  await activity.log(ctx, 'invoice.rejected', { entityType: 'Invoice', entityId: inv._id, summary: reason ? `Rejected: ${reason}` : 'Rejected' });
  return get(user, inv._id);
}

/** Delete invoice, its payments, its RAG chunks, its notifications and the stored document. */
async function remove(user, id, ctx) {
  const inv = await findScoped(user.businessId, id);
  if (inv.status === 'processing') throw AppError.conflict('Invoice is being processed; try again in a moment');
  const payments = await Payment.countDocuments({ businessId: user.businessId, invoiceId: inv._id });
  if (inv.document?.key && !inv.document.purgedAt) {
    try {
      await storage.remove(inv.document.provider, inv.document.key);
    } catch (err) {
      logger.warn('Stored document could not be deleted', { invoiceId: String(inv._id), err: err.message });
    }
  }
  await Promise.all([
    Payment.deleteMany({ businessId: user.businessId, invoiceId: inv._id }),
    ragService.removeInvoice(user.businessId, inv._id),
    Notification.deleteMany({ businessId: user.businessId, invoiceId: inv._id }),
  ]);
  await Invoice.deleteOne({ _id: inv._id, businessId: user.businessId });
  await activity.log(ctx, 'invoice.deleted', {
    entityType: 'Invoice', entityId: inv._id,
    summary: `Deleted ${inv.data?.invoiceNumber || inv.document?.originalName || 'invoice'}${payments ? ` and ${payments} payment(s)` : ''}`,
  });
  return { deleted: true, paymentsDeleted: payments };
}

module.exports = {
  runtime, upload, processInvoice, runValidation, recoverStaleProcessing, reprocess, list, get, getDocument, update, verify, reject, remove,
  paymentStatusFor, isOverdue, serializeSummary, buildListFilter,
};
