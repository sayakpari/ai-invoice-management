/** Vendors list + detail. Shapes copy backend/src/services/vendorService.js (MOCKED backend). */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import { installFakeBackend } from '../../test/fakeBackend';
import { renderSignedIn } from '../../test/renderApp';
import { getBackendHealth } from '../../api/system';

vi.mock('../../api/system', () => ({ getBackendHealth: vi.fn() }));

const vendor = (o = {}) => ({
  id: 'v1', name: 'Sharma Traders', gstin: '27AAPFU0939F1ZV', invoiceCount: 2,
  totalInvoiced: 2360000, totalPaid: 1000000, outstanding: 1360000, overdueCount: 1, lastInvoiceDate: '2026-11-15T00:00:00.000Z', ...o,
});

let backend;
beforeEach(() => {
  backend = installFakeBackend();
  vi.mocked(getBackendHealth).mockResolvedValue({ status: 'ok', db: 'connected' });
});

describe('vendors list', () => {
  test('shows each vendor with ₹ totals, overdue count and DD/MM/YYYY date, linking to the detail page', async () => {
    backend.on('GET /vendors', () => ({ status: 200, data: { items: [vendor()], pagination: { page: 1, limit: 20, total: 1 } } }));
    await renderSignedIn(backend, '/vendors');
    const table = await screen.findByRole('table');
    const row = within(table).getByRole('row', { name: /Sharma Traders/ });
    expect(row).toHaveTextContent('₹23,600.00');
    expect(row).toHaveTextContent('₹13,600.00');
    expect(row).toHaveTextContent('1 overdue');
    expect(row).toHaveTextContent('15/11/2026');
    expect(within(row).getByRole('link', { name: 'Sharma Traders' })).toHaveAttribute('href', '/vendors/v1');
  });

  test('search is sent to the backend and an empty result says so', async () => {
    backend.on('GET /vendors', ({ params }) => ({ status: 200, data: { items: params.q ? [] : [vendor()], pagination: { page: 1, limit: 20, total: params.q ? 0 : 1 } } }));
    const { user } = await renderSignedIn(backend, '/vendors');
    await screen.findByRole('table');
    await user.type(screen.getByLabelText('Search'), 'zzz');
    expect(await screen.findByText('No vendors match your search')).toBeInTheDocument();
    expect(backend.calls('GET /vendors').at(-1).params.q).toBe('zzz');
  });

  test('empty and error states', async () => {
    backend.on('GET /vendors', () => ({ status: 200, data: { items: [], pagination: { page: 1, limit: 20, total: 0 } } }));
    await renderSignedIn(backend, '/vendors');
    expect(await screen.findByText('No vendors yet')).toBeInTheDocument();
  });

  test('a failed load shows an error with Try again', async () => {
    backend.on('GET /vendors', () => ({ status: 500, data: { error: { code: 'INTERNAL', message: 'Something went wrong' } } }));
    const { user } = await renderSignedIn(backend, '/vendors');
    expect(await screen.findByText('Could not load vendors')).toBeInTheDocument();
    backend.on('GET /vendors', () => ({ status: 200, data: { items: [vendor()], pagination: { page: 1, limit: 20, total: 1 } } }));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });
});

describe('vendor detail', () => {
  const detail = () => ({
    vendor: { id: 'v1', name: 'Sharma Traders', gstin: '27AAPFU0939F1ZV', address: null, email: null, phone: null },
    stats: { invoiceCount: 2, totalInvoiced: 2360000, totalPaid: 1000000, outstanding: 1360000, overdueCount: 1 },
    invoices: [{ _id: 'i1', status: 'verified', paymentStatus: 'partially_paid', amountPaid: 1000000, data: { invoiceNumber: 'ST-1', invoiceDate: '2026-11-01T00:00:00.000Z', dueDate: '2026-12-01T00:00:00.000Z', grandTotal: 1180000 } }],
  });

  test('shows stats and invoices, and saves only the changed contact fields', async () => {
    backend.on('GET /vendors/:id', () => ({ status: 200, data: detail() }));
    backend.on('PUT /vendors/:id', ({ body }) => ({ status: 200, data: { ...detail().vendor, ...body } }));
    const { user } = await renderSignedIn(backend, '/vendors/v1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Sharma Traders' })).toBeInTheDocument();
    expect(screen.getByText('₹13,600')).toBeInTheDocument(); // outstanding tile (whole rupees)
    expect(screen.getByRole('link', { name: /ST-1/ })).toHaveAttribute('href', '/invoices/i1');
    expect(screen.getByText(/Dated 01\/11\/2026 · due 01\/12\/2026/)).toBeInTheDocument();

    const save = await screen.findByRole('button', { name: 'Save details' });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('Phone'), '+91 98200 00000');
    await user.click(save);
    expect(await screen.findByText('Vendor details saved.')).toBeInTheDocument();
    expect(backend.calls('PUT /vendors/v1')[0].body).toEqual({ phone: '+91 98200 00000' });
  });

  test('another business\'s vendor (404 from the backend) shows "Vendor not found"', async () => {
    backend.on('GET /vendors/:id', () => ({ status: 404, data: { error: { code: 'NOT_FOUND', message: 'Vendor not found' } } }));
    await renderSignedIn(backend, '/vendors/other');
    expect(await screen.findByText('Vendor not found')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('link', { name: /All vendors/ })).toBeInTheDocument());
  });
});
