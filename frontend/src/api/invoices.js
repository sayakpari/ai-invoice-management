/**
 * Invoice endpoints (backend: src/routes/index.js → invoiceController → invoiceService).
 * Amounts are integer paise, dates "YYYY-MM-DD". Every call is scoped to the signed-in user's business
 * by the backend; the frontend never sends a business id.
 */
import { api } from './client';

/**
 * Saving and verifying may wait for a sleeping AI service to wake (backend AI_WAKE_TIMEOUT_MS, 90 s) before the
 * GST check can run, so these requests must outlast that wait.
 */
export const GST_CHECK_TIMEOUT_MS = 150000;

export const MAX_UPLOAD_MB = 10; // backend MAX_UPLOAD_MB default; the backend still enforces its own limit
export const ACCEPTED_TYPES = { 'application/pdf': 'PDF', 'image/jpeg': 'JPG', 'image/png': 'PNG' };
export const ACCEPT_ATTR = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

/** Drop empty filters so URLs and requests stay clean. */
function clean(params) {
  return Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
}

/** GET /api/invoices → { items: InvoiceSummary[], pagination: { page, limit, total, pages } } */
export async function listInvoices(params, { signal } = {}) {
  const { data } = await api.get('/invoices', { params: clean(params), signal });
  return data;
}

/** GET /api/invoices/:id → InvoiceDetail (data, extraction, validation, duplicate, payments, version…) */
export async function getInvoice(id, { signal } = {}) {
  const { data } = await api.get(`/invoices/${id}`, { signal });
  return data;
}

/**
 * POST /api/invoices/upload (multipart field "file") → 201 InvoiceSummary (status "processing"/"review_required").
 * onProgress receives 0–100 while the file is sent.
 */
export async function uploadInvoice(file, { onProgress, signal } = {}) {
  const form = new FormData();
  form.append('file', file);
  const { data } = await api.post('/invoices/upload', form, {
    signal,
    timeout: 120000,
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress: (e) => {
      if (onProgress && e.total) onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
    },
  });
  return data;
}

/**
 * PUT /api/invoices/:id {data?, notes?, version} → InvoiceDetail. 409 CONFLICT when someone else saved first;
 * for a verified invoice also 409 VALIDATION_WARNING / VALIDATION_UNAVAILABLE, which need acknowledging.
 */
export async function updateInvoice(id, body) {
  const { data } = await api.put(`/invoices/${id}`, body, { timeout: GST_CHECK_TIMEOUT_MS });
  return data;
}

/** POST /api/invoices/:id/verify → InvoiceDetail. 409 DUPLICATE_WARNING / VALIDATION_WARNING / VALIDATION_UNAVAILABLE need acknowledging. */
export async function verifyInvoice(id, body) {
  const { data } = await api.post(`/invoices/${id}/verify`, body, { timeout: GST_CHECK_TIMEOUT_MS });
  return data;
}

export async function rejectInvoice(id, reason) {
  const { data } = await api.post(`/invoices/${id}/reject`, reason ? { reason } : {});
  return data;
}

export async function reprocessInvoice(id) {
  const { data } = await api.post(`/invoices/${id}/reprocess`);
  return data;
}

export async function deleteInvoice(id) {
  const { data } = await api.delete(`/invoices/${id}`);
  return data;
}

/** GET /api/invoices/:id/document → Blob (sent with the Bearer token, so it cannot be a plain <img src>). */
export async function getInvoiceDocument(id, { signal } = {}) {
  const { data } = await api.get(`/invoices/${id}/document`, { responseType: 'blob', signal, timeout: 60000 });
  return data;
}

/** Client-side pre-check so obvious mistakes fail instantly. Returns an error message or null. */
export function checkUploadFile(file) {
  if (!ACCEPTED_TYPES[file.type]) return 'Only PDF, JPG and PNG files can be uploaded.';
  if (file.size === 0) return 'This file is empty.';
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return `This file is larger than ${MAX_UPLOAD_MB} MB.`;
  return null;
}
