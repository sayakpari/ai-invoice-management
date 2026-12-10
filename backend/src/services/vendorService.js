'use strict';
const mongoose = require('mongoose');
const { Vendor, Invoice } = require('../models');
const AppError = require('../utils/AppError');
const { normalizeName, nameSimilarity, escapeRegex } = require('../utils/fuzzy');
const { todayIST } = require('../utils/dates');

const NAME_MATCH_THRESHOLD = 0.9;

/**
 * Find or create the vendor for a verified invoice. Matching order:
 *  1. Same GSTIN in this business (authoritative identifier).
 *  2. Very similar normalised name, when neither side has a conflicting GSTIN.
 *  3. Otherwise create a new vendor.
 */
async function upsertFromInvoiceData(businessId, vendorData) {
  const name = vendorData?.name?.trim();
  if (!name) return null;
  const gstin = vendorData.gstin || null;
  const normalizedName = normalizeName(name) || name.toLowerCase();

  let vendor = gstin ? await Vendor.findOne({ businessId, gstin }) : null;
  if (!vendor) {
    const candidates = await Vendor.find({ businessId, $or: [{ normalizedName }, { gstin: { $exists: false } }, { gstin: null }] }).limit(500);
    vendor = candidates
      .filter((v) => !(gstin && v.gstin && v.gstin !== gstin))
      .map((v) => ({ v, s: v.normalizedName === normalizedName ? 1 : nameSimilarity(v.name, name) }))
      .filter((x) => x.s >= NAME_MATCH_THRESHOLD)
      .sort((a, b) => b.s - a.s)[0]?.v || null;
  }

  if (vendor) {
    // Fill gaps only; never silently overwrite data a user may have curated.
    let changed = false;
    for (const f of ['gstin', 'address', 'email', 'phone']) {
      if (!vendor[f] && vendorData[f]) {
        vendor[f] = vendorData[f];
        changed = true;
      }
    }
    if (changed) {
      try {
        await vendor.save();
      } catch (err) {
        if (err.code !== 11000) throw err; // GSTIN already used by another vendor: keep existing link
      }
    }
    return vendor;
  }

  try {
    return await Vendor.create({
      businessId, name, normalizedName, gstin: gstin || undefined,
      address: vendorData.address || undefined, email: vendorData.email || undefined, phone: vendorData.phone || undefined,
    });
  } catch (err) {
    if (err.code === 11000 && gstin) return Vendor.findOne({ businessId, gstin }); // concurrent create
    throw err;
  }
}

/** Vendors with per-vendor invoice totals (vendor grouping). */
async function list(businessId, { q, page = 1, limit = 20, sort = '-totalInvoiced', vendorId } = {}) {
  const bid = new mongoose.Types.ObjectId(String(businessId));
  const today = todayIST();
  const match = { businessId: bid };
  if (vendorId) match._id = new mongoose.Types.ObjectId(String(vendorId));
  if (q) match.$or = [{ name: { $regex: escapeRegex(q), $options: 'i' } }, { gstin: { $regex: escapeRegex(q.toUpperCase()) } }];

  const sortField = sort.replace(/^-/, '');
  const sortDir = sort.startsWith('-') ? -1 : 1;
  const allowedSort = { name: 'name', totalInvoiced: 'totalInvoiced', outstanding: 'outstanding', invoiceCount: 'invoiceCount' };

  const pipeline = [
    { $match: match },
    {
      $lookup: {
        from: 'invoices',
        let: { vid: '$_id' },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ['$vendorId', '$$vid'] }, { $eq: ['$businessId', bid] }, { $eq: ['$status', 'verified'] }] } } },
          {
            $project: {
              total: { $ifNull: ['$data.grandTotal', 0] },
              paid: '$amountPaid',
              overdue: { $and: [{ $lt: ['$data.dueDate', today] }, { $ne: ['$paymentStatus', 'paid'] }, { $eq: [{ $type: '$data.dueDate' }, 'date'] }] },
              invoiceDate: '$data.invoiceDate',
            },
          },
        ],
        as: 'inv',
      },
    },
    {
      $project: {
        name: 1, gstin: 1, address: 1, email: 1, phone: 1, createdAt: 1,
        invoiceCount: { $size: '$inv' },
        totalInvoiced: { $sum: '$inv.total' },
        totalPaid: { $sum: '$inv.paid' },
        overdueCount: { $size: { $filter: { input: '$inv', cond: '$$this.overdue' } } },
        lastInvoiceDate: { $max: '$inv.invoiceDate' },
      },
    },
    { $addFields: { outstanding: { $subtract: ['$totalInvoiced', '$totalPaid'] } } },
    { $sort: { [allowedSort[sortField] || 'totalInvoiced']: sortDir, _id: 1 } },
    { $facet: { items: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'n' }] } },
  ];
  const [res] = await Vendor.aggregate(pipeline);
  return {
    items: res.items.map(({ _id, ...v }) => ({ id: _id.toString(), ...v })),
    pagination: { page, limit, total: res.total[0]?.n || 0 },
  };
}

async function get(businessId, vendorId) {
  const vendor = await Vendor.findOne({ _id: vendorId, businessId }).lean();
  if (!vendor) throw AppError.notFound('Vendor not found');
  const { items } = await list(businessId, { vendorId: vendor._id, page: 1, limit: 1 });
  const stats = items.find((v) => v.id === vendor._id.toString()) || {};
  const invoices = await Invoice.find({ businessId, vendorId: vendor._id })
    .sort({ 'data.invoiceDate': -1 })
    .limit(100)
    .select('status data.invoiceNumber data.invoiceDate data.dueDate data.grandTotal amountPaid paymentStatus')
    .lean();
  return {
    vendor: { id: vendor._id.toString(), name: vendor.name, gstin: vendor.gstin || null, address: vendor.address || null, email: vendor.email || null, phone: vendor.phone || null, createdAt: vendor.createdAt },
    stats: {
      invoiceCount: stats.invoiceCount || 0,
      totalInvoiced: stats.totalInvoiced || 0,
      totalPaid: stats.totalPaid || 0,
      outstanding: stats.outstanding || 0,
      overdueCount: stats.overdueCount || 0,
    },
    invoices,
  };
}

async function update(businessId, vendorId, changes) {
  const vendor = await Vendor.findOne({ _id: vendorId, businessId });
  if (!vendor) throw AppError.notFound('Vendor not found');
  for (const [k, v] of Object.entries(changes)) vendor[k] = v === '' ? undefined : v;
  if (changes.name) vendor.normalizedName = normalizeName(changes.name) || changes.name.toLowerCase();
  await vendor.save();
  return { id: vendor._id.toString(), name: vendor.name, gstin: vendor.gstin || null, address: vendor.address || null, email: vendor.email || null, phone: vendor.phone || null };
}

/** Resolve a free-text vendor name (e.g. from a chat question) to this business's vendor ids. */
async function resolveByName(businessId, name, threshold = 0.75) {
  if (!name) return [];
  const vendors = await Vendor.find({ businessId }).select('name gstin').limit(2000).lean();
  return vendors
    .map((v) => ({ v, s: nameSimilarity(v.name, name) }))
    .filter((x) => x.s >= threshold || normalizeName(x.v.name).includes(normalizeName(name)))
    .sort((a, b) => b.s - a.s)
    .slice(0, 5)
    .map((x) => x.v);
}

module.exports = { upsertFromInvoiceData, list, get, update, resolveByName };
