'use strict';
/**
 * Dashboard analytics. Every figure is computed by MongoDB aggregation over VERIFIED invoices
 * of the caller's business. The LLM is never involved in computing any total.
 */
const mongoose = require('mongoose');
const { Invoice, Payment, Business } = require('../models');
const gstFiling = require('./gstFilingService');
const { todayIST, addDays, startOfMonth } = require('../utils/dates');
const activity = require('./activityService');
const { serializeSummary } = require('./invoiceService');

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const balanceExpr = { $subtract: [{ $ifNull: ['$data.grandTotal', 0] }, '$amountPaid'] };

async function summary(businessId, today = todayIST()) {
  const bid = oid(businessId);
  const weekEnd = addDays(today, 7);
  const [agg] = await Invoice.aggregate([
    { $match: { businessId: bid } },
    {
      $facet: {
        byStatus: [{ $group: { _id: '$status', n: { $sum: 1 } } }],
        money: [
          { $match: { status: 'verified' } },
          {
            $group: {
              _id: null,
              count: { $sum: 1 },
              invoiced: { $sum: { $ifNull: ['$data.grandTotal', 0] } },
              paid: { $sum: '$amountPaid' },
              overdue: { $sum: { $cond: [{ $and: [{ $ne: ['$paymentStatus', 'paid'] }, { $lt: ['$data.dueDate', today] }, { $eq: [{ $type: '$data.dueDate' }, 'date'] }] }, balanceExpr, 0] } },
              overdueCount: { $sum: { $cond: [{ $and: [{ $ne: ['$paymentStatus', 'paid'] }, { $lt: ['$data.dueDate', today] }, { $eq: [{ $type: '$data.dueDate' }, 'date'] }] }, 1, 0] } },
              dueThisWeek: { $sum: { $cond: [{ $and: [{ $ne: ['$paymentStatus', 'paid'] }, { $gte: ['$data.dueDate', today] }, { $lte: ['$data.dueDate', weekEnd] }] }, balanceExpr, 0] } },
            },
          },
        ],
        paymentStatus: [
          { $match: { status: 'verified' } },
          {
            $group: {
              _id: {
                $cond: [
                  { $and: [{ $ne: ['$paymentStatus', 'paid'] }, { $lt: ['$data.dueDate', today] }, { $eq: [{ $type: '$data.dueDate' }, 'date'] }] },
                  'overdue',
                  '$paymentStatus',
                ],
              },
              n: { $sum: 1 },
              amount: { $sum: { $ifNull: ['$data.grandTotal', 0] } },
            },
          },
        ],
      },
    },
  ]);
  const m = agg.money[0] || { count: 0, invoiced: 0, paid: 0, overdue: 0, overdueCount: 0, dueThisWeek: 0 };
  const statusCounts = Object.fromEntries(agg.byStatus.map((s) => [s._id, s.n]));
  return {
    cards: {
      totalInvoices: m.count,
      totalInvoiced: m.invoiced,
      totalPaid: m.paid,
      totalOutstanding: m.invoiced - m.paid,
      totalOverdue: m.overdue,
      overdueCount: m.overdueCount,
      dueThisWeek: m.dueThisWeek,
      pendingReview: statusCounts.review_required || 0,
      processing: (statusCounts.processing || 0) + (statusCounts.uploaded || 0),
      failed: statusCounts.failed || 0,
    },
    documentStatus: statusCounts,
    paymentStatus: ['unpaid', 'partially_paid', 'paid', 'overdue'].map((s) => {
      const row = agg.paymentStatus.find((x) => x._id === s);
      return { status: s, count: row?.n || 0, amount: row?.amount || 0 };
    }),
  };
}

async function gstBreakdown(businessId, { from, to } = {}) {
  const match = { businessId: oid(businessId), status: 'verified' };
  if (from || to) {
    match['data.invoiceDate'] = {};
    if (from) match['data.invoiceDate'].$gte = from;
    if (to) match['data.invoiceDate'].$lte = to;
  }
  const [r] = await Invoice.aggregate([
    { $match: match },
    {
      $group: {
        _id: null,
        cgst: { $sum: { $ifNull: ['$data.cgst', 0] } },
        sgst: { $sum: { $ifNull: ['$data.sgst', 0] } },
        igst: { $sum: { $ifNull: ['$data.igst', 0] } },
        cess: { $sum: { $ifNull: ['$data.cess', 0] } },
        taxable: { $sum: { $ifNull: ['$data.taxableValue', 0] } },
        count: { $sum: 1 },
      },
    },
  ]);
  const x = r || { cgst: 0, sgst: 0, igst: 0, cess: 0, taxable: 0, count: 0 };
  return { cgst: x.cgst, sgst: x.sgst, igst: x.igst, cess: x.cess, totalTax: x.cgst + x.sgst + x.igst + x.cess, taxableValue: x.taxable, invoiceCount: x.count };
}

/**
 * Monthly figures for the last N months (gaps filled with 0), by INVOICE DATE, verified invoices only:
 * invoiced amount, invoice count, payments, taxable value, and GST split into CGST, SGST, IGST and cess
 * (`gst` = their sum, kept for older clients).
 */
async function monthly(businessId, { months = 12 } = {}, today = todayIST()) {
  const bid = oid(businessId);
  const start = startOfMonth(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - (months - 1), 1)));
  const [inv, pay] = await Promise.all([
    Invoice.aggregate([
      { $match: { businessId: bid, status: 'verified', 'data.invoiceDate': { $gte: start } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$data.invoiceDate' } },
          invoiced: { $sum: { $ifNull: ['$data.grandTotal', 0] } },
          count: { $sum: 1 },
          gst: { $sum: { $add: [{ $ifNull: ['$data.cgst', 0] }, { $ifNull: ['$data.sgst', 0] }, { $ifNull: ['$data.igst', 0] }, { $ifNull: ['$data.cess', 0] }] } },
          cgst: { $sum: { $ifNull: ['$data.cgst', 0] } },
          sgst: { $sum: { $ifNull: ['$data.sgst', 0] } },
          igst: { $sum: { $ifNull: ['$data.igst', 0] } },
          cess: { $sum: { $ifNull: ['$data.cess', 0] } },
          taxable: { $sum: { $ifNull: ['$data.taxableValue', 0] } },
        },
      },
    ]),
    Payment.aggregate([
      { $match: { businessId: bid, paidOn: { $gte: start } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$paidOn' } }, paid: { $sum: '$amount' } } },
    ]),
  ]);
  const invMap = new Map(inv.map((r) => [r._id, r]));
  const payMap = new Map(pay.map((r) => [r._id, r.paid]));
  const out = [];
  for (let i = 0; i < months; i += 1) {
    const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1));
    const key = d.toISOString().slice(0, 7);
    const r = invMap.get(key);
    out.push({
      month: key,
      invoiced: r?.invoiced || 0,
      invoiceCount: r?.count || 0,
      taxableValue: r?.taxable || 0,
      cgst: r?.cgst || 0,
      sgst: r?.sgst || 0,
      igst: r?.igst || 0,
      cess: r?.cess || 0,
      gst: r?.gst || 0,
      paid: payMap.get(key) || 0,
    });
  }
  return out;
}

async function vendors(businessId, { limit = 10, from, to } = {}) {
  const match = { businessId: oid(businessId), status: 'verified' };
  if (from || to) {
    match['data.invoiceDate'] = {};
    if (from) match['data.invoiceDate'].$gte = from;
    if (to) match['data.invoiceDate'].$lte = to;
  }
  const rows = await Invoice.aggregate([
    { $match: match },
    {
      $group: {
        _id: { $ifNull: ['$vendorId', '$data.vendor.name'] },
        vendorName: { $first: '$data.vendor.name' },
        vendorId: { $first: '$vendorId' },
        invoiced: { $sum: { $ifNull: ['$data.grandTotal', 0] } },
        paid: { $sum: '$amountPaid' },
        count: { $sum: 1 },
      },
    },
    { $addFields: { outstanding: { $subtract: ['$invoiced', '$paid'] } } },
    { $sort: { invoiced: -1 } },
    { $limit: limit },
  ]);
  return rows.map((r) => ({ vendorId: r.vendorId ? String(r.vendorId) : null, vendorName: r.vendorName || 'Unknown', invoiced: r.invoiced, paid: r.paid, outstanding: r.outstanding, invoiceCount: r.count }));
}

async function dueList(businessId, { kind, days = 7, limit = 10 }, today = todayIST()) {
  const filter = { businessId: oid(businessId), status: 'verified', paymentStatus: { $ne: 'paid' } };
  filter['data.dueDate'] = kind === 'overdue' ? { $lt: today } : { $gte: today, $lte: addDays(today, days) };
  const rows = await Invoice.find(filter).sort({ 'data.dueDate': 1 }).limit(limit).lean();
  return rows.map(serializeSummary);
}

async function overview(businessId) {
  const today = todayIST();
  const [s, gst, gstThisMonth, monthlySeries, topVendors, upcoming, overdue, recent, activityRows, business] = await Promise.all([
    summary(businessId, today),
    gstBreakdown(businessId),
    gstBreakdown(businessId, { from: startOfMonth(today), to: today }),
    monthly(businessId, { months: 6 }, today),
    vendors(businessId, { limit: 5 }),
    dueList(businessId, { kind: 'upcoming', days: 7 }, today),
    dueList(businessId, { kind: 'overdue' }, today),
    Invoice.find({ businessId }).sort({ createdAt: -1 }).limit(6).lean(),
    activity.listForBusiness(businessId, { limit: 10 }),
    Business.findById(businessId).select('gstin settings').lean(),
  ]);
  return {
    asOf: today.toISOString().slice(0, 10),
    ...s,
    gst,
    gstThisMonth,
    monthly: monthlySeries,
    topVendors,
    upcomingPayments: upcoming,
    overdueInvoices: overdue,
    recentInvoices: recent.map(serializeSummary),
    gstFiling: gstFiling.forBusiness(business, today),
    recentActivity: activityRows.map((a) => ({ id: String(a._id), action: a.action, summary: a.summary || null, user: a.userId?.name || null, createdAt: a.createdAt })),
  };
}

async function gstFilingFor(businessId, today = todayIST()) {
  const business = await Business.findById(businessId).select('gstin settings').lean();
  return gstFiling.forBusiness(business, today);
}

module.exports = { overview, summary, monthly, vendors, gstBreakdown, dueList, gstFilingFor };
