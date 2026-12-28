/**
 * Pure helpers for the review form (no React), unit tested in reviewForm.test.js.
 *
 * The form keeps exactly what the user typed (strings: "11800.50", "01/11/2026"), so typing is never
 * fought by re-formatting. fromForm() converts back to the backend wire format (integer paise,
 * "YYYY-MM-DD") and reports problems per field path ("vendor.gstin", "items.0.unitPrice").
 */
import { paiseToInput, parseRupees, isoToDisplay, parseDisplayDate } from '../../utils/format';
import { normalizeGstin, hasGstinShape } from '../../utils/gstin';

export const AMOUNT_FIELDS = [
  ['taxableValue', 'Taxable value'],
  ['cgst', 'CGST'],
  ['sgst', 'SGST'],
  ['igst', 'IGST'],
  ['cess', 'Cess'],
  ['subtotal', 'Subtotal (before discount)'],
  ['discount', 'Discount'],
  ['otherCharges', 'Other charges'],
  ['roundOff', 'Round off'],
  ['grandTotal', 'Grand total'],
];
export const ITEM_FIELDS = [
  ['description', 'Description', 'text'],
  ['hsnSac', 'HSN/SAC', 'text'],
  ['quantity', 'Quantity', 'number'],
  ['unit', 'Unit', 'text'],
  ['unitPrice', 'Unit price (₹)', 'money'],
  ['taxRate', 'Tax rate (%)', 'number'],
  ['taxableValue', 'Taxable value (₹)', 'money'],
  ['lineTotal', 'Line total (₹)', 'money'],
];
const TEXT_FIELDS = ['invoiceNumber', 'placeOfSupply', 'paymentTerms', 'poNumber'];

/** Human names for field paths, used in warnings ("Check these fields: Vendor GSTIN"). */
export const FIELD_LABELS = {
  'vendor.name': 'Vendor name', 'vendor.gstin': 'Vendor GSTIN', 'vendor.address': 'Vendor address',
  'customer.name': 'Buyer name', 'customer.gstin': 'Buyer GSTIN',
  invoiceNumber: 'Invoice number', invoiceDate: 'Invoice date', dueDate: 'Due date',
  placeOfSupply: 'Place of supply', paymentTerms: 'Payment terms', poNumber: 'PO number', items: 'Line items',
  ...Object.fromEntries(AMOUNT_FIELDS),
};
export const fieldLabel = (path) => {
  const m = /^items\.(\d+)\.(\w+)$/.exec(path || '');
  if (m) return `Item ${Number(m[1]) + 1} ${(ITEM_FIELDS.find(([k]) => k === m[2])?.[1] || m[2]).toLowerCase()}`;
  return FIELD_LABELS[path] || path;
};

const str = (v) => (v == null ? '' : String(v));
const emptyItem = () => Object.fromEntries(ITEM_FIELDS.map(([k]) => [k, '']));

export function toForm(data = {}) {
  const d = data || {};
  return {
    vendor: { name: str(d.vendor?.name), gstin: str(d.vendor?.gstin), address: str(d.vendor?.address) },
    customer: { name: str(d.customer?.name), gstin: str(d.customer?.gstin) },
    ...Object.fromEntries(TEXT_FIELDS.map((k) => [k, str(d[k])])),
    invoiceDate: isoToDisplay(d.invoiceDate),
    dueDate: isoToDisplay(d.dueDate),
    ...Object.fromEntries(AMOUNT_FIELDS.map(([k]) => [k, paiseToInput(d[k])])),
    items: (d.items || []).map((it) => ({
      ...emptyItem(),
      description: str(it.description), hsnSac: str(it.hsnSac), unit: str(it.unit),
      quantity: str(it.quantity), taxRate: str(it.taxRate),
      unitPrice: paiseToInput(it.unitPrice), taxableValue: paiseToInput(it.taxableValue), lineTotal: paiseToInput(it.lineTotal),
    })),
  };
}

export const newItem = emptyItem;

const textOrNull = (v) => (v.trim() ? v.trim() : null);

function parseNumber(v, { min = 0, max = 1e9 } = {}) {
  const t = v.trim().replace(/,/g, '');
  if (!t) return { value: null };
  if (!/^\d+(\.\d+)?$/.test(t)) return { error: 'Enter a number' };
  const n = Number(t);
  if (n < min || n > max) return { error: `Must be between ${min} and ${max}` };
  return { value: n };
}

/** Only the shape blocks saving: a supplier's document can carry a wrong GSTIN, which the GST check then flags. */
function parseGstin(v) {
  const g = normalizeGstin(v);
  if (!g) return { value: null };
  if (!hasGstinShape(g)) return { error: 'GSTIN must be 15 characters, e.g. 27AAPFU0939F1ZV' };
  return { value: g };
}

/** Form → { data, errors }. `errors` maps field paths to messages; data is null when there are errors. */
export function fromForm(form) {
  const errors = {};
  const take = (path, r) => {
    if (r.error) errors[path] = r.error;
    return r.value ?? null;
  };
  const data = {
    vendor: { name: textOrNull(form.vendor.name), gstin: take('vendor.gstin', parseGstin(form.vendor.gstin)), address: textOrNull(form.vendor.address) },
    customer: { name: textOrNull(form.customer.name), gstin: take('customer.gstin', parseGstin(form.customer.gstin)) },
    invoiceDate: take('invoiceDate', parseDisplayDate(form.invoiceDate)),
    dueDate: take('dueDate', parseDisplayDate(form.dueDate)),
  };
  for (const k of TEXT_FIELDS) data[k] = textOrNull(form[k]);
  for (const [k] of AMOUNT_FIELDS) data[k] = take(k, parseRupees(form[k], { allowNegative: k === 'roundOff' }));
  data.items = form.items.map((it, i) => ({
    description: textOrNull(it.description),
    hsnSac: textOrNull(it.hsnSac),
    quantity: take(`items.${i}.quantity`, parseNumber(it.quantity)),
    unit: textOrNull(it.unit),
    unitPrice: take(`items.${i}.unitPrice`, parseRupees(it.unitPrice)),
    taxRate: take(`items.${i}.taxRate`, parseNumber(it.taxRate, { max: 100 })),
    taxableValue: take(`items.${i}.taxableValue`, parseRupees(it.taxableValue)),
    lineTotal: take(`items.${i}.lineTotal`, parseRupees(it.lineTotal)),
  }));
  if (data.invoiceDate && data.dueDate && data.dueDate < data.invoiceDate) errors.dueDate = 'Due date is before the invoice date';
  return { data: Object.keys(errors).length ? null : data, errors };
}

/**
 * Live arithmetic check while editing (the backend's GST validation does the full check on save):
 *   taxable value + CGST + SGST + IGST + cess + other charges + round off  vs  grand total
 * Returns null when there is not enough data, else { computed, grandTotal, difference } in paise.
 */
export function quickTotals(form) {
  const v = (k, neg = false) => parseRupees(form[k], { allowNegative: neg }).value;
  const taxable = v('taxableValue');
  const grandTotal = v('grandTotal');
  if (taxable == null || grandTotal == null) return null;
  const computed = taxable + ['cgst', 'sgst', 'igst', 'cess', 'otherCharges'].reduce((s, k) => s + (v(k) || 0), 0) + (v('roundOff', true) || 0);
  return { computed, grandTotal, difference: grandTotal - computed };
}

/** Path for an issue/confidence key shown on a form field ("items.0.taxRate" stays; "items" → items section). */
export function issuesByField(issues = []) {
  const map = {};
  for (const issue of issues) {
    if (!issue.field) continue;
    (map[issue.field] ||= []).push(issue);
  }
  return map;
}
