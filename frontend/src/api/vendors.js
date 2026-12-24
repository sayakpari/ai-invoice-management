/** Vendors (backend services/vendorService.js): created from verified invoices; totals over verified invoices. */
import { api } from './client';

export async function listVendors(params, { signal } = {}) {
  const { data } = await api.get('/vendors', { params, signal });
  return data; // { items: [{ id, name, gstin, invoiceCount, totalInvoiced, totalPaid, outstanding, overdueCount, lastInvoiceDate }], pagination }
}
export async function getVendor(id, { signal } = {}) {
  const { data } = await api.get(`/vendors/${id}`, { signal });
  return data; // { vendor, stats, invoices }
}
export async function updateVendor(id, body) {
  const { data } = await api.put(`/vendors/${id}`, body);
  return data;
}
