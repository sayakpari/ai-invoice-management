/** Notifications. Shapes copy backend/src/services/notificationService.js (MOCKED backend). */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { installFakeBackend } from '../../test/fakeBackend';
import { renderSignedIn } from '../../test/renderApp';
import { getBackendHealth } from '../../api/system';

vi.mock('../../api/system', () => ({ getBackendHealth: vi.fn() }));

const note = (o = {}) => ({ id: 'n1', type: 'payment_overdue', title: 'Payment overdue: ST-1', message: '₹11,800.00 to Sharma Traders was due on 01/12/2026.', invoiceId: 'inv-a', read: false, email: {}, createdAt: '2026-12-02T03:30:00.000Z', ...o });

let backend;
let items;
beforeEach(() => {
  backend = installFakeBackend();
  vi.mocked(getBackendHealth).mockResolvedValue({ status: 'ok', db: 'connected' });
  items = [note(), note({ id: 'n2', type: 'gst_filing_due', title: 'GSTR-3B due on 20/12/2026', message: 'For November 2026.', invoiceId: null })];
  backend.on('GET /notifications', ({ params }) => {
    const shown = params.unreadOnly ? items.filter((n) => !n.read) : items;
    return { status: 200, data: { items: shown, pagination: { page: 1, limit: 20, total: shown.length }, unread: items.filter((n) => !n.read).length } };
  });
  backend.on('PUT /notifications/:id/read', ({ id }) => { items = items.map((n) => (n.id === id ? { ...n, read: true } : n)); return { status: 200, data: { read: true } }; });
  backend.on('PUT /notifications/read-all', () => { items = items.map((n) => ({ ...n, read: true })); return { status: 200, data: { updated: 2 } }; });
});

describe('notifications', () => {
  test('lists notifications with IST time, invoice link and the GST portal link', async () => {
    await renderSignedIn(backend, '/notifications');
    expect(await screen.findByText('Payment overdue: ST-1')).toBeInTheDocument();
    expect(screen.getAllByText(/^02\/12\/2026, \d{2}:\d{2}/)).toHaveLength(2); // formatDateTime in IST
    expect(screen.getByRole('link', { name: 'Open invoice' })).toHaveAttribute('href', '/invoices/inv-a');
    expect(screen.getByRole('link', { name: /Confirm on the GST portal/ })).toHaveAttribute('href', 'https://www.gst.gov.in/');
    expect(screen.getAllByText('Unread:')).toHaveLength(2);
  });

  test('mark one read, then mark all read', async () => {
    const { user } = await renderSignedIn(backend, '/notifications');
    await user.click(await screen.findByRole('button', { name: 'Mark "Payment overdue: ST-1" as read' }));
    expect(screen.getAllByText('Unread:')).toHaveLength(1);
    expect(backend.calls('PUT /notifications/n1/read')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Mark all as read (1)' }));
    expect(await screen.findByText('GSTR-3B due on 20/12/2026')).toBeInTheDocument();
    await screen.findByText('Payment overdue: ST-1');
    expect(screen.queryByText('Unread:')).not.toBeInTheDocument();
  });

  test('unread-only filter with an empty state, and an error state', async () => {
    items = items.map((n) => ({ ...n, read: true }));
    const { user } = await renderSignedIn(backend, '/notifications');
    await screen.findByText('Payment overdue: ST-1');
    await user.selectOptions(screen.getByLabelText('Show'), 'unread');
    expect(await screen.findByText('No unread notifications')).toBeInTheDocument();
    expect(backend.calls('GET /notifications').at(-1).params.unreadOnly).toBe('true');
  });

  test('a failed load shows an error state', async () => {
    backend.on('GET /notifications', () => 'NETWORK_ERROR');
    await renderSignedIn(backend, '/notifications');
    expect(await screen.findByText('Could not load notifications')).toBeInTheDocument();
  });
});
