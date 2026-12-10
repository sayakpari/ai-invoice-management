'use strict';
/**
 * Payments are separate documents; the invoice keeps a denormalised amountPaid/paymentStatus.
 *
 * Concurrency: the invoice is updated with ONE atomic conditional update whose filter requires
 * amountPaid + amount <= grandTotal. Two simultaneous payments can therefore never over-pay an
 * invoice — the second one fails the condition. If writing the Payment document then fails, the
 * increment is compensated. (With an Atlas replica set this could also be a multi-document
 * transaction; the compensating approach works on every deployment, including tests.)
 */
const mongoose = require('mongoose');
const { Payment, Invoice } = require('../models');
const AppError = require('../utils/AppError');
const activity = require('./activityService');
const { formatINR } = require('../utils/money');
const { parseDateOnly, todayIST } = require('../utils/dates');

/** Aggregation-pipeline update that applies a delta and recomputes paymentStatus atomically. */
function applyDelta(delta, paidOn) {
  const newPaid = { $add: ['$amountPaid', delta] };
  const set = {
    amountPaid: newPaid,
    paymentStatus: {
      $switch: {
        branches: [
          { case: { $and: [{ $gt: ['$data.grandTotal', 0] }, { $gte: [newPaid, '$data.grandTotal'] }] }, then: 'paid' },
          { case: { $gt: [newPaid, 0] }, then: 'partially_paid' },
        ],
        default: 'unpaid',
      },
    },
  };
  if (paidOn) set.lastPaymentAt = { $max: ['$lastPaymentAt', paidOn] };
  return [{ $set: set }];
}

function serialize(p, inv) {
  return {
    id: p._id.toString(),
    invoiceId: String(p.invoiceId?._id || p.invoiceId),
    invoiceNumber: inv?.data?.invoiceNumber ?? p.invoiceId?.data?.invoiceNumber ?? null,
    vendorName: inv?.data?.vendor?.name ?? p.invoiceId?.data?.vendor?.name ?? null,
    vendorId: p.vendorId ? String(p.vendorId) : null,
    amount: p.amount,
    paidOn: p.paidOn,
    method: p.method,
    reference: p.reference || null,
    notes: p.notes || null,
    recordedBy: p.recordedBy?.name || null,
    createdAt: p.createdAt,
  };
}

async function create(user, input, ctx) {
  if (!mongoose.isValidObjectId(input.invoiceId)) throw AppError.notFound('Invoice not found');
  const paidOn = parseDateOnly(input.paidOn) || todayIST();
  const inv = await Invoice.findOne({ _id: input.invoiceId, businessId: user.businessId });
  if (!inv) throw AppError.notFound('Invoice not found');
  if (inv.status !== 'verified') throw AppError.badRequest('Payments can only be recorded against verified invoices');
  if (inv.data?.grandTotal == null) throw AppError.badRequest('Invoice has no grand total');

  const updated = await Invoice.findOneAndUpdate(
    {
      _id: inv._id,
      businessId: user.businessId,
      status: 'verified',
      $expr: { $lte: [{ $add: ['$amountPaid', input.amount] }, '$data.grandTotal'] },
    },
    applyDelta(input.amount, paidOn),
    { new: true, updatePipeline: true },
  );
  if (!updated) {
    const fresh = await Invoice.findById(inv._id).lean();
    const balance = fresh.data.grandTotal - fresh.amountPaid;
    throw new AppError(400, 'OVERPAYMENT', `Payment exceeds the outstanding balance of ${formatINR(balance)}`, { balance });
  }

  let payment;
  try {
    payment = await Payment.create({
      businessId: user.businessId,
      invoiceId: inv._id,
      vendorId: inv.vendorId,
      amount: input.amount,
      paidOn,
      method: input.method,
      reference: input.reference,
      notes: input.notes,
      recordedBy: user.id,
    });
  } catch (err) {
    await Invoice.updateOne({ _id: inv._id }, applyDelta(-input.amount), { updatePipeline: true }); // compensate
    throw err;
  }

  await activity.log(ctx, 'payment.recorded', {
    entityType: 'Payment', entityId: payment._id,
    summary: `${formatINR(input.amount)} paid against ${inv.data.invoiceNumber} (${inv.data.vendor?.name})`,
  });
  return {
    payment: serialize(payment, updated),
    invoice: { id: updated._id.toString(), amountPaid: updated.amountPaid, balance: updated.data.grandTotal - updated.amountPaid, paymentStatus: updated.paymentStatus },
  };
}

async function list(user, q) {
  const filter = { businessId: user.businessId };
  if (q.invoiceId) filter.invoiceId = q.invoiceId;
  if (q.vendorId) filter.vendorId = q.vendorId;
  if (q.method) filter.method = q.method;
  if (q.dateFrom || q.dateTo) {
    filter.paidOn = {};
    if (q.dateFrom) filter.paidOn.$gte = parseDateOnly(q.dateFrom);
    if (q.dateTo) filter.paidOn.$lte = parseDateOnly(q.dateTo);
  }
  const [items, total, totals] = await Promise.all([
    Payment.find(filter)
      .sort({ paidOn: -1, _id: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .populate({ path: 'invoiceId', select: 'data.invoiceNumber data.vendor.name' })
      .populate({ path: 'recordedBy', select: 'name' })
      .lean(),
    Payment.countDocuments(filter),
    Payment.aggregate([{ $match: filter }, { $group: { _id: null, sum: { $sum: '$amount' } } }]),
  ]);
  return {
    items: items.map((p) => serialize(p)),
    pagination: { page: q.page, limit: q.limit, total, pages: Math.ceil(total / q.limit) },
    totalAmount: totals[0]?.sum || 0,
  };
}

async function get(user, id) {
  if (!mongoose.isValidObjectId(id)) throw AppError.notFound('Payment not found');
  const p = await Payment.findOne({ _id: id, businessId: user.businessId })
    .populate({ path: 'invoiceId', select: 'data.invoiceNumber data.vendor.name data.grandTotal amountPaid' })
    .populate({ path: 'recordedBy', select: 'name' })
    .lean();
  if (!p) throw AppError.notFound('Payment not found');
  return serialize(p);
}

/** Owner-only: remove a mistaken payment and restore the invoice balance atomically. */
async function remove(user, id, ctx) {
  if (!mongoose.isValidObjectId(id)) throw AppError.notFound('Payment not found');
  const p = await Payment.findOneAndDelete({ _id: id, businessId: user.businessId });
  if (!p) throw AppError.notFound('Payment not found');
  await Invoice.updateOne({ _id: p.invoiceId, businessId: user.businessId }, applyDelta(-p.amount), { updatePipeline: true });
  await activity.log(ctx, 'payment.deleted', { entityType: 'Payment', entityId: p._id, summary: `Payment of ${formatINR(p.amount)} deleted` });
  return { deleted: true };
}

module.exports = { create, list, get, remove };
