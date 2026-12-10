'use strict';
/**
 * Conversion between the wire format of invoice data (JSON: dates "YYYY-MM-DD", amounts integer paise)
 * and the stored format (Date objects). Used for both AI output and user corrections, so both go
 * through identical sanitisation.
 */
const { parseDateOnly, toDateOnlyString } = require('./dates');
const { normalizeGstin } = require('./gstin');

const AMOUNT_FIELDS = ['subtotal', 'discount', 'taxableValue', 'cgst', 'sgst', 'igst', 'cess', 'otherCharges', 'roundOff', 'grandTotal'];
const TEXT_FIELDS = ['invoiceNumber', 'paymentTerms', 'poNumber', 'placeOfSupply'];
const PARTY_FIELDS = ['name', 'gstin', 'address', 'email', 'phone'];
const ITEM_FIELDS = ['description', 'hsnSac', 'quantity', 'unit', 'unitPrice', 'taxRate', 'taxableValue', 'lineTotal'];

const paiseOrNull = (v) => (Number.isSafeInteger(v) ? v : null);
const strOrNull = (v, max = 500) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const safeDate = (v) => {
  try {
    return parseDateOnly(v);
  } catch {
    return null;
  }
};

function party(p = {}) {
  const out = {};
  for (const f of PARTY_FIELDS) out[f] = strOrNull(p?.[f]);
  out.gstin = out.gstin ? normalizeGstin(out.gstin).slice(0, 15) : null;
  return out;
}

/** Wire JSON -> storage object. Unknown fields are dropped; wrong types become null. */
function fromWire(input = {}) {
  const data = {
    vendor: party(input.vendor),
    customer: party(input.customer),
    invoiceDate: safeDate(input.invoiceDate),
    dueDate: safeDate(input.dueDate),
    currency: 'INR',
    items: Array.isArray(input.items)
      ? input.items.slice(0, 200).map((it) => ({
        description: strOrNull(it?.description),
        hsnSac: strOrNull(it?.hsnSac, 12),
        quantity: numOrNull(it?.quantity),
        unit: strOrNull(it?.unit, 20),
        unitPrice: paiseOrNull(it?.unitPrice),
        taxRate: numOrNull(it?.taxRate),
        taxableValue: paiseOrNull(it?.taxableValue),
        lineTotal: paiseOrNull(it?.lineTotal),
      }))
      : [],
  };
  for (const f of TEXT_FIELDS) data[f] = strOrNull(input[f], 200);
  for (const f of AMOUNT_FIELDS) data[f] = paiseOrNull(input[f]);
  return data;
}

/** Storage object (mongoose doc or lean) -> wire JSON. */
function toWire(d) {
  if (!d) return null;
  const plain = typeof d.toObject === 'function' ? d.toObject() : d;
  const out = {
    vendor: party(plain.vendor),
    customer: party(plain.customer),
    invoiceDate: toDateOnlyString(plain.invoiceDate),
    dueDate: toDateOnlyString(plain.dueDate),
    currency: plain.currency || 'INR',
    items: (plain.items || []).map((it) => {
      const o = {};
      for (const f of ITEM_FIELDS) o[f] = it[f] ?? null;
      return o;
    }),
  };
  for (const f of TEXT_FIELDS) out[f] = plain[f] ?? null;
  for (const f of AMOUNT_FIELDS) out[f] = plain[f] ?? null;
  return out;
}

/** Flattened list of field paths whose values differ between two wire objects (for "corrected fields"). */
function diffFields(a, b, prefix = '') {
  const changed = [];
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    const va = a?.[k];
    const vb = b?.[k];
    const path = prefix ? `${prefix}.${k}` : k;
    if (k === 'items') {
      if (JSON.stringify(va || []) !== JSON.stringify(vb || [])) changed.push('items');
    } else if (va && vb && typeof va === 'object' && typeof vb === 'object') {
      changed.push(...diffFields(va, vb, path));
    } else if ((va ?? null) !== (vb ?? null)) {
      changed.push(path);
    }
  }
  return changed;
}

module.exports = { fromWire, toWire, diffFields, AMOUNT_FIELDS };
