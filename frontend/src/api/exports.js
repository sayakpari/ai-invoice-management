/**
 * Excel downloads (backend: GET /api/exports/*.xlsx). The files are private, so they are fetched with
 * the sign-in token and saved from a temporary in-browser URL.
 */
import { api } from './client';

function filenameFrom(headers, fallback) {
  const m = /filename="?([^";]+)"?/i.exec(headers?.['content-disposition'] || '');
  return m ? m[1] : fallback;
}

function clean(params) {
  return Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
}

async function download(path, params, fallbackName) {
  const res = await api.get(path, { params: clean(params), responseType: 'blob', timeout: 120000 });
  const name = filenameFrom(res.headers, fallbackName);
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { name, truncated: res.headers?.['x-export-truncated'] === 'true', rows: Number(res.headers?.['x-export-rows']) || null };
}

/** The invoice list with the same filters as the Invoices screen (no paging). */
export const exportInvoices = (filters) => download('/exports/invoices.xlsx', filters, 'invoices.xlsx');

/** Monthly CGST/SGST/IGST summary of verified invoices. */
export const exportGstSummary = (months = 12) => download('/exports/gst-summary.xlsx', { months }, 'gst-summary.xlsx');
