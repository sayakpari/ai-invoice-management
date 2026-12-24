'use strict';
/**
 * Excel (.xlsx) exports. Everything is scoped to the caller's business (same filters as the screens).
 *
 *  invoicesWorkbook  — the invoice list with the user's current filters (all statuses unless filtered)
 *  gstSummaryWorkbook — monthly CGST/SGST/IGST/cess of VERIFIED invoices + invoice-wise detail
 *
 * Every text cell goes through utils/spreadsheet.safeText (formula-injection protection).
 */
const writeXlsxFile = require('write-excel-file/node').default;
const { Invoice } = require('../models');
const invoiceService = require('./invoiceService');
const analytics = require('./analyticsService');
const gstFiling = require('./gstFilingService');
const { cell } = require('../utils/spreadsheet');
const { todayIST, toDateOnlyString, startOfMonth } = require('../utils/dates');

const MAX_ROWS = 10000;

const STATUS_LABEL = {
  uploaded: 'Queued', processing: 'Processing', review_required: 'Needs review', verified: 'Verified', failed: 'Failed', rejected: 'Rejected',
};
const PAYMENT_LABEL = { unpaid: 'Unpaid', partially_paid: 'Partially paid', paid: 'Paid', overdue: 'Overdue' };

const INVOICE_COLUMNS = [
  ['Invoice number', 18, (i) => cell.text(i.data?.invoiceNumber)],
  ['Vendor', 28, (i) => cell.text(i.data?.vendor?.name)],
  ['Vendor GSTIN', 18, (i) => cell.text(i.data?.vendor?.gstin)],
  ['Invoice date', 12, (i) => cell.date(i.data?.invoiceDate)],
  ['Due date', 12, (i) => cell.date(i.data?.dueDate)],
  ['Place of supply', 18, (i) => cell.text(i.data?.placeOfSupply)],
  ['Status', 14, (i) => cell.text(STATUS_LABEL[i.status] || i.status)],
  ['Payment', 14, (i) => cell.text(i.status === 'verified' ? PAYMENT_LABEL[invoiceService.isOverdue(i) ? 'overdue' : i.paymentStatus] : null)],
  ['Taxable value', 16, (i) => cell.money(i.data?.taxableValue)],
  ['CGST', 14, (i) => cell.money(i.data?.cgst)],
  ['SGST', 14, (i) => cell.money(i.data?.sgst)],
  ['IGST', 14, (i) => cell.money(i.data?.igst)],
  ['Cess', 12, (i) => cell.money(i.data?.cess)],
  ['Grand total', 16, (i) => cell.money(i.data?.grandTotal)],
  ['Paid', 16, (i) => cell.money(i.status === 'verified' ? i.amountPaid || 0 : null)],
  ['Balance', 16, (i) => cell.money(i.status === 'verified' && i.data?.grandTotal != null ? i.data.grandTotal - (i.amountPaid || 0) : null)],
  ['Original file', 24, (i) => cell.text(i.document?.originalName)],
];

function invoiceSheet(rows) {
  return {
    sheet: 'Invoices',
    data: [INVOICE_COLUMNS.map(([h]) => cell.header(h)), ...rows.map((inv) => INVOICE_COLUMNS.map(([, , f]) => f(inv)))],
    columns: INVOICE_COLUMNS.map(([, width]) => ({ width })),
    stickyRowsCount: 1,
  };
}

function notesSheet(lines) {
  return { sheet: 'Read me', data: lines.map((l) => [cell.text(l)]), columns: [{ width: 120 }] };
}

const SORTS = { invoiceDate: 'data.invoiceDate', dueDate: 'data.dueDate', grandTotal: 'data.grandTotal', createdAt: 'createdAt', vendorName: 'data.vendor.name' };

async function invoicesWorkbook(user, query) {
  const filter = invoiceService.buildListFilter(user.businessId, query);
  const sortKey = (query.sort || '-createdAt').replace(/^-/, '');
  const dir = (query.sort || '-createdAt').startsWith('-') ? -1 : 1;
  const rows = await Invoice.find(filter).sort({ [SORTS[sortKey] || 'createdAt']: dir, _id: dir }).limit(MAX_ROWS + 1).lean();
  const truncated = rows.length > MAX_ROWS;
  const today = todayIST();
  const buffer = await writeXlsxFile([
    invoiceSheet(rows.slice(0, MAX_ROWS)),
    notesSheet([
      `Exported on ${toDateOnlyString(today)} (India time). Amounts in rupees; dates DD/MM/YYYY.`,
      'Only VERIFIED invoices count in totals, GST figures and payments. Other statuses are listed for reference.',
      truncated ? `Only the first ${MAX_ROWS} invoices are included. Narrow the filters to export the rest.` : `${rows.length} invoice(s) included.`,
    ]),
  ]).toBuffer();
  return { buffer, filename: `invoices-${toDateOnlyString(today)}.xlsx`, rowCount: Math.min(rows.length, MAX_ROWS), truncated };
}

async function gstSummaryWorkbook(user, { months = 12 } = {}) {
  const today = todayIST();
  const series = await analytics.monthly(user.businessId, { months }, today);
  const from = startOfMonth(new Date(`${series[0].month}-01T00:00:00Z`));
  const invoices = await Invoice.find({ businessId: user.businessId, status: 'verified', 'data.invoiceDate': { $gte: from, $lte: today } })
    .sort({ 'data.invoiceDate': 1, _id: 1 }).limit(MAX_ROWS).lean();

  const sum = (k) => series.reduce((s, m) => s + (m[k] || 0), 0);
  const monthLabel = (key) => new Date(`${key}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const header = ['Month', 'Invoices', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Cess', 'Total GST', 'Invoiced (incl. GST)'];
  const line = (label, m, bold = false) => [
    cell.text(label), cell.int(m.invoiceCount), cell.money(m.taxableValue), cell.money(m.cgst), cell.money(m.sgst),
    cell.money(m.igst), cell.money(m.cess), cell.money(m.cgst + m.sgst + m.igst + m.cess), cell.money(m.invoiced),
  ].map((c) => (bold ? cell.bold(c) : c));

  const totals = { invoiceCount: sum('invoiceCount'), taxableValue: sum('taxableValue'), cgst: sum('cgst'), sgst: sum('sgst'), igst: sum('igst'), cess: sum('cess'), invoiced: sum('invoiced') };
  const buffer = await writeXlsxFile([
    {
      sheet: 'GST by month',
      data: [header.map(cell.header), ...series.map((m) => line(monthLabel(m.month), m)), line('Total', totals, true)],
      columns: [{ width: 12 }, { width: 10 }, ...Array(7).fill({ width: 18 })],
      stickyRowsCount: 1,
    },
    { ...invoiceSheet(invoices), sheet: 'Verified invoices' },
    notesSheet([
      `GST summary for ${monthLabel(series[0].month)} to ${monthLabel(series.at(-1).month)}, exported on ${toDateOnlyString(today)} (India time).`,
      'Months are by INVOICE DATE. Only VERIFIED invoices are included. Amounts in rupees.',
      'This is input tax on your purchase invoices as read from the documents and checked by you. It is not a GST return.',
      gstFiling.DISCLAIMER,
    ]),
  ]).toBuffer();
  return { buffer, filename: `gst-summary-${toDateOnlyString(today)}.xlsx`, rowCount: series.length };
}

module.exports = { invoicesWorkbook, gstSummaryWorkbook, MAX_ROWS };
