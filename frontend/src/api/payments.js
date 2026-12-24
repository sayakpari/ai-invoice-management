/** Payments (backend services/paymentService.js). Amounts in paise; paidOn "YYYY-MM-DD". */
import { api } from './client';

export const PAYMENT_METHODS = [
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'upi', label: 'UPI' },
  { value: 'cash', label: 'Cash' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'card', label: 'Card' },
  { value: 'other', label: 'Other' },
];
export const methodLabel = (m) => PAYMENT_METHODS.find((x) => x.value === m)?.label || m;

export async function listPayments(params, { signal } = {}) {
  const clean = Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v !== '' && v != null));
  const { data } = await api.get('/payments', { params: clean, signal });
  return data; // { items, pagination, totalAmount }
}
export async function createPayment(body) {
  const { data } = await api.post('/payments', body);
  return data; // { payment, invoice: { id, amountPaid, balance, paymentStatus } }
}
export async function deletePayment(id) {
  const { data } = await api.delete(`/payments/${id}`);
  return data;
}
