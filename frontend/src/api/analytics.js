/** Dashboard analytics (backend: services/analyticsService.js — verified invoices only, computed by MongoDB, never by the AI). */
import { api } from './client';

export async function getOverview({ signal } = {}) {
  const { data } = await api.get('/analytics/overview', { signal });
  return data;
}

/** → { items: [{ month: "2026-11", invoiced, invoiceCount, taxableValue, cgst, sgst, igst, cess, gst, paid }] } */
export async function getMonthly(months = 12, { signal } = {}) {
  const { data } = await api.get('/analytics/monthly', { params: { months }, signal });
  return data;
}
