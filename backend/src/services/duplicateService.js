'use strict';
/**
 * Duplicate invoice detection — deterministic first, fuzzy second.
 *
 *  EXACT    : same business AND (identical file hash
 *             OR same vendor [GSTIN, else normalised name] + same normalised invoice number)
 *  POSSIBLE : weighted similarity score >= POSSIBLE_THRESHOLD over
 *             invoice number (0.40), vendor (0.25), amount (0.20), date (0.15)
 *
 * Detection never deletes or rejects anything; it only flags the invoice so a human decides.
 */
const { Invoice } = require('../models');
const { normalizeInvoiceNumber, similarity, nameSimilarity } = require('../utils/fuzzy');
const { addDays } = require('../utils/dates');

const POSSIBLE_THRESHOLD = 0.75;
const WEIGHTS = { invoiceNumber: 0.4, vendor: 0.25, amount: 0.2, date: 0.15 };

function vendorScore(a, b) {
  if (a.gstin && b.gstin) return a.gstin === b.gstin ? 1 : 0;
  return nameSimilarity(a.name, b.name);
}

function amountScore(a, b) {
  if (a == null || b == null) return 0;
  if (a === b) return 1;
  const diff = Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1);
  return diff <= 0.01 ? 0.8 : diff <= 0.05 ? 0.4 : 0;
}

function dateScore(a, b) {
  if (!a || !b) return 0;
  const days = Math.abs(new Date(a) - new Date(b)) / 86400000;
  return days === 0 ? 1 : days <= 3 ? 0.7 : days <= 10 ? 0.3 : 0;
}

/** Score one candidate against the invoice. Pure function — unit tested directly. */
function compare(inv, cand) {
  const a = inv.data || {};
  const b = cand.data || {};
  const fields = [];
  const n1 = normalizeInvoiceNumber(a.invoiceNumber);
  const n2 = normalizeInvoiceNumber(b.invoiceNumber);
  const s = {
    invoiceNumber: n1 && n2 ? similarity(n1, n2) : 0,
    vendor: vendorScore(a.vendor || {}, b.vendor || {}),
    amount: amountScore(a.grandTotal, b.grandTotal),
    date: dateScore(a.invoiceDate, b.invoiceDate),
  };
  if (n1 && n1 === n2) fields.push('invoiceNumber');
  if (s.vendor === 1 && a.vendor?.gstin) fields.push('vendorGstin');
  else if (s.vendor >= 0.9) fields.push('vendorName');
  if (s.amount === 1) fields.push('grandTotal');
  if (s.date === 1) fields.push('invoiceDate');

  const sameFile = inv.document?.sha256 && inv.document.sha256 === cand.document?.sha256;
  if (sameFile) fields.push('identicalFile');
  const sameVendor = a.vendor?.gstin && b.vendor?.gstin ? a.vendor.gstin === b.vendor.gstin : s.vendor >= 0.9;
  const exact = Boolean(sameFile || (n1 && n1 === n2 && sameVendor));

  const score = Object.entries(WEIGHTS).reduce((acc, [k, w]) => acc + w * s[k], 0);
  return { exact, score: exact ? 1 : Math.round(score * 100) / 100, matchedFields: fields };
}

async function findDuplicates(inv) {
  const d = inv.data || {};
  const or = [];
  if (inv.document?.sha256) or.push({ 'document.sha256': inv.document.sha256 });
  if (d.vendor?.gstin) or.push({ 'data.vendor.gstin': d.vendor.gstin });
  if (d.grandTotal != null) or.push({ 'data.grandTotal': d.grandTotal });
  if (d.invoiceNumber) or.push({ 'data.invoiceNumber': { $regex: `^${normalizeInvoiceNumber(d.invoiceNumber).split('').join('[^A-Za-z0-9]*')}$`, $options: 'i' } });
  if (d.invoiceDate) or.push({ 'data.invoiceDate': { $gte: addDays(d.invoiceDate, -10), $lte: addDays(d.invoiceDate, 10) } });
  if (!or.length) return { status: 'none', candidates: [] };

  const candidates = await Invoice.find({
    businessId: inv.businessId, // isolation: never compare across businesses
    _id: { $ne: inv._id },
    status: { $nin: ['rejected', 'failed'] },
    $or: or,
  })
    .select('data.invoiceNumber data.invoiceDate data.grandTotal data.vendor document.sha256 status')
    .sort({ createdAt: -1 })
    .limit(300)
    .lean();

  const matches = candidates
    .map((c) => ({ c, r: compare(inv, c) }))
    .filter(({ r }) => r.exact || r.score >= POSSIBLE_THRESHOLD)
    .sort((x, y) => y.r.score - x.r.score)
    .slice(0, 5);

  return {
    status: matches.some((m) => m.r.exact) ? 'exact' : matches.length ? 'possible' : 'none',
    candidates: matches.map(({ c, r }) => ({
      invoiceId: c._id,
      invoiceNumber: c.data?.invoiceNumber || null,
      vendorName: c.data?.vendor?.name || null,
      score: r.score,
      matchedFields: r.matchedFields,
    })),
  };
}

module.exports = { findDuplicates, compare, POSSIBLE_THRESHOLD };
