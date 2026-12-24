/** Payments. Shapes copy backend/src/services/paymentService.js (MOCKED backend). */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { installFakeBackend } from '../../test/fakeBackend';
import { renderSignedIn } from '../../test/renderApp';
import { invoiceSummary } from '../../test/invoiceFixtures';
import { getBackendHealth } from '../../api/system';

vi.mock('../../api/system', () => ({ getBackendHealth: vi.fn() }));

const payment = (o = {}) => ({
  id: 'p1', invoiceId: 'inv-a', invoiceNumber: 'ST-1', vendorName: 'Sharma Traders', vendorId: 'v1', amount: 500000,
  paidOn: '2026-12-05T00:00:00.000Z', method: 'upi', reference: 'UTR123', notes: null, recordedBy: 'Asha Rao', createdAt: '2026-12-05T06:00:00.000Z', ...o,
});
const page = (items, totalAmount = items.reduce((s, p) => s + p.amount, 0)) => ({ status: 200, data: { items, pagination: { page: 1, limit: 20, total: items.length, pages: 1 }, totalAmount } });
const unpaid = invoiceSummary({ id: 'inv-a', invoiceNumber: 'ST-1', status: 'verified', paymentStatus: 'unpaid', grandTotal: 1180000, balance: 1180000 });

let backend;
let stored;
beforeEach(() => {
  backend = installFakeBackend();
  vi.mocked(getBackendHealth).mockResolvedValue({ status: 'ok', db: 'connected' });
  stored = [payment()];
  backend.on('GET /payments', ({ params }) => page(params.method ? stored.filter((p) => p.method === params.method) : stored));
  backend.on('GET /invoices', ({ params }) => ({ status: 200, data: { items: params.paymentStatus === 'unpaid' ? [unpaid] : [], pagination: { page: 1, limit: 100, total: 1, pages: 1 } } }));
});

describe('payments', () => {
  test('lists payments with ₹ amount, DD/MM/YYYY date, method and the shown total', async () => {
    await renderSignedIn(backend, '/payments');
    const item = (await screen.findByRole('link', { name: 'ST-1' })).closest('li');
    expect(item).toHaveTextContent('₹5,000.00');
    expect(item).toHaveTextContent('Paid 05/12/2026 by UPI · ref UTR123 · recorded by Asha Rao');
    expect(screen.getByRole('heading', { name: 'Total shown: ₹5,000.00' })).toBeInTheDocument();
  });

  test('the method filter is sent to the backend; no match shows an empty state', async () => {
    const { user } = await renderSignedIn(backend, '/payments');
    await screen.findByRole('link', { name: 'ST-1' });
    await user.selectOptions(screen.getByLabelText('Method'), 'cash');
    expect(await screen.findByText('No payments match these filters')).toBeInTheDocument();
    expect(backend.calls('GET /payments').at(-1).params).toMatchObject({ method: 'cash' });
  });

  test('records a payment: refuses more than the balance, then sends paise and the date', async () => {
    backend.on('POST /payments', ({ body }) => {
      stored = [payment({ id: 'p2', amount: body.amount }), ...stored];
      return { status: 201, data: { payment: payment({ id: 'p2', amount: body.amount }), invoice: { id: 'inv-a', amountPaid: body.amount, balance: 1180000 - body.amount, paymentStatus: 'partially_paid' } } };
    });
    const { user } = await renderSignedIn(backend, '/payments');
    await user.click(await screen.findByRole('button', { name: 'Record payment' }));
    await user.selectOptions(await screen.findByLabelText('Invoice'), 'inv-a');
    expect(screen.getByText('Balance ₹11,800.00')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Amount (₹)'), '20000');
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    expect(screen.getByText('More than the balance (₹11,800.00)')).toBeInTheDocument();
    expect(backend.calls('POST /payments')).toHaveLength(0);

    await user.clear(screen.getByLabelText('Amount (₹)'));
    await user.type(screen.getByLabelText('Amount (₹)'), '2,500.50');
    await user.clear(screen.getByLabelText('Paid on'));
    await user.type(screen.getByLabelText('Paid on'), '10/12/2026');
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    expect(await screen.findByText(/Payment of ₹2,500.50 recorded for ST-1. Remaining balance: ₹9,299.50./)).toBeInTheDocument();
    expect(backend.calls('POST /payments')[0].body).toEqual({ invoiceId: 'inv-a', amount: 250050, paidOn: '2026-12-10', method: 'bank_transfer' });
  });

  test('?record=<invoiceId> (from the review screen) opens the form with that invoice chosen', async () => {
    await renderSignedIn(backend, '/payments?record=inv-a');
    expect(await screen.findByLabelText('Invoice')).toHaveValue('inv-a');
  });

  test('an owner can delete a payment after confirming', async () => {
    backend.on('DELETE /payments/:id', ({ id }) => { stored = stored.filter((p) => p.id !== id); return { status: 200, data: { deleted: true } }; });
    const { user } = await renderSignedIn(backend, '/payments');
    await user.click(await screen.findByRole('button', { name: 'Delete payment of ₹5,000.00 for ST-1' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete this payment?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete payment' }));
    expect(await screen.findByText(/Payment of ₹5,000.00 deleted/)).toBeInTheDocument();
    expect(await screen.findByText('No payments recorded yet')).toBeInTheDocument();
  });

  test('an accountant does not get the delete button (owner-only on the backend too)', async () => {
    backend.setUser({ role: 'accountant' });
    await renderSignedIn(backend, '/payments');
    await screen.findByRole('link', { name: 'ST-1' });
    expect(screen.queryByRole('button', { name: /Delete payment/ })).not.toBeInTheDocument();
  });

  test('a failed load shows an error state', async () => {
    backend.on('GET /payments', () => 'NETWORK_ERROR');
    await renderSignedIn(backend, '/payments');
    expect(await screen.findByText('Could not load payments')).toBeInTheDocument();
  });
});
