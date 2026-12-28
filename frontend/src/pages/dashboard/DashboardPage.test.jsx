/** Dashboard + Excel exports. Response shapes copy backend/src/services/analyticsService.js. */
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, within, waitFor, fireEvent } from '@testing-library/react';
import { installFakeBackend } from '../../test/fakeBackend';
import { renderSignedIn } from '../../test/renderApp';
import { invoiceSummary, listHandler } from '../../test/invoiceFixtures';
import { getBackendHealth } from '../../api/system';

vi.mock('../../api/system', () => ({ getBackendHealth: vi.fn() }));

const month = (key, o = {}) => ({ month: key, invoiced: 0, invoiceCount: 0, taxableValue: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, gst: 0, paid: 0, ...o });
const MONTHS = [
  month('2026-11', { invoiceCount: 1, taxableValue: 1000000, igst: 180000, gst: 180000, invoiced: 1180000 }),
  month('2026-12', { invoiceCount: 2, taxableValue: 2000000, cgst: 180000, sgst: 180000, gst: 360000, invoiced: 2360000 }),
];

function overview(o = {}) {
  return {
    asOf: '2026-12-24',
    cards: { totalInvoices: 3, totalInvoiced: 354000000, totalPaid: 100000000, totalOutstanding: 254000000, totalOverdue: 1180000, overdueCount: 1, dueThisWeek: 0, pendingReview: 2, processing: 0, failed: 0 },
    documentStatus: {}, paymentStatus: [],
    gst: { cgst: 180000, sgst: 180000, igst: 180000, cess: 0, totalTax: 540000, taxableValue: 3000000, invoiceCount: 3 },
    gstThisMonth: { cgst: 180000, sgst: 180000, igst: 0, cess: 0, totalTax: 360000, taxableValue: 2000000, invoiceCount: 2 },
    monthly: MONTHS,
    topVendors: [{ vendorId: 'v1', vendorName: 'Sharma Traders', invoiced: 2360000, paid: 0, outstanding: 2360000, invoiceCount: 2 }],
    upcomingPayments: [],
    overdueInvoices: [invoiceSummary({ id: 'od1', invoiceNumber: 'OD-1', status: 'verified', paymentStatus: 'overdue', dueDate: '2026-12-01T00:00:00.000Z' })],
    recentInvoices: [],
    gstFiling: {
      items: [
        { code: 'GSTR-3B', label: 'GSTR-3B', period: '2026-11', dueDate: '2026-12-20', daysLeft: 2, remind: true, confirmOnPortal: true },
        { code: 'GSTR-1', label: 'GSTR-1', period: '2026-12', dueDate: '2027-01-11', daysLeft: 18, remind: false, confirmOnPortal: true },
      ],
      settings: { enabled: true, remindDaysBefore: 3, returns: [], usingDefaults: true },
      businessHasGstin: true,
      disclaimer: 'These are reminders based on your settings, not official dates. Confirm on the GST portal (gst.gov.in).',
    },
    recentActivity: [],
    ...o,
  };
}

let backend;
let clickSpy;
beforeEach(() => {
  backend = installFakeBackend();
  vi.mocked(getBackendHealth).mockResolvedValue({ status: 'ok', db: 'connected' });
  backend.on('GET /analytics/overview', () => ({ status: 200, data: overview() }));
  backend.on('GET /analytics/monthly', ({ params }) => ({ status: 200, data: { items: params.months === 12 ? [month('2026-01'), ...MONTHS] : MONTHS } }));
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => {
  clickSpy.mockRestore();
  delete URL.createObjectURL;
  delete URL.revokeObjectURL;
});

describe('dashboard', () => {
  test('tiles, review banner, vendors and overdue payments in Indian formats', async () => {
    await renderSignedIn(backend, '/');
    expect(await screen.findByText('₹35,40,000')).toBeInTheDocument(); // total spend (lakh grouping)
    expect(screen.getByRole('link', { name: /2 invoices waiting for your review/ })).toHaveAttribute('href', '/invoices?status=review_required');
    expect(screen.getByText(/as of 24\/12\/2026/)).toBeInTheDocument();
    expect(screen.getByText('Sharma Traders')).toBeInTheDocument();
    const overdue = screen.getByRole('heading', { name: 'Overdue payments' }).closest('section');
    expect(within(overdue).getByRole('link', { name: /OD-1/ })).toHaveAttribute('href', '/invoices/od1');
    expect(within(overdue).getByText('Due 01/12/2026')).toBeInTheDocument();
  });

  test('GST filing reminders say "Confirm on the GST portal" and use DD/MM/YYYY', async () => {
    await renderSignedIn(backend, '/');
    const card = (await screen.findByRole('heading', { name: 'GST filing reminders' })).closest('section');
    expect(within(card).getAllByText('Confirm on the GST portal')).toHaveLength(2);
    expect(within(card).getByText('20/12/2026')).toBeInTheDocument();
    expect(within(card).getByText(/in 2 days/)).toBeInTheDocument();
    expect(within(card).getByText(/not official dates/)).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /gst.gov.in/ })).toHaveAttribute('href', 'https://www.gst.gov.in/');
  });

  test('monthly GST table shows CGST, SGST and IGST separately with totals; the period can change', async () => {
    const { user } = await renderSignedIn(backend, '/');
    const table = await screen.findByRole('table', { name: /GST by month/ });
    const dec = within(table).getByRole('rowheader', { name: /Dec 2026/ }).closest('tr');
    expect(within(dec).getAllByText('₹1,800.00')).toHaveLength(2); // CGST and SGST
    expect(within(dec).getByText('₹3,600.00')).toBeInTheDocument();
    const nov = within(table).getByRole('rowheader', { name: /Nov 2026/ }).closest('tr');
    expect(within(nov).getAllByText('₹1,800.00')).toHaveLength(2); // IGST + total
    const totals = within(table).getByRole('rowheader', { name: 'Total' }).closest('tr');
    expect(within(totals).getByText('₹5,400.00')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Period'), '12');
    await waitFor(() => expect(backend.calls('GET /analytics/monthly').at(-1).params.months).toBe(12));
    expect(await within(screen.getByRole('table', { name: /GST by month/ })).findByRole('rowheader', { name: /Jan 2026/ })).toBeInTheDocument();
  });

  test('chart columns describe their values and show a tooltip on keyboard focus', async () => {
    await renderSignedIn(backend, '/');
    const col = await screen.findByRole('button', { name: /Dec 2026: total GST ₹3,600.00; CGST ₹1,800.00, SGST ₹1,800.00, IGST ₹0.00/ });
    fireEvent.focus(col);
    expect(within(col).getByRole('tooltip')).toHaveTextContent('Total₹3,600.00');
    fireEvent.blur(col);
    expect(within(col).queryByRole('tooltip')).not.toBeInTheDocument();
  });

  test('empty state before anything is verified', async () => {
    backend.on('GET /analytics/overview', () => ({ status: 200, data: overview({ cards: { ...overview().cards, totalInvoices: 0, pendingReview: 0 } }) }));
    await renderSignedIn(backend, '/');
    expect(await screen.findByText('No verified invoices yet')).toBeInTheDocument();
  });

  test('error state keeps the page title and offers a retry', async () => {
    backend.on('GET /analytics/overview', () => 'NETWORK_ERROR');
    const { user } = await renderSignedIn(backend, '/');
    expect(await screen.findByText('Could not load the dashboard')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    backend.on('GET /analytics/overview', () => ({ status: 200, data: overview() }));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('₹35,40,000')).toBeInTheDocument();
  });
});

describe('Excel export buttons', () => {
  const xlsx = (name) => () => ({ status: 200, data: new Blob(['PK']), headers: { 'content-disposition': `attachment; filename="${name}"`, 'x-export-rows': '3' } });

  test('dashboard downloads the 12-month GST summary', async () => {
    backend.on('GET /exports/gst-summary.xlsx', xlsx('gst-summary-2026-12-24.xlsx'));
    const { user } = await renderSignedIn(backend, '/');
    await user.click(await screen.findByRole('button', { name: 'GST summary (Excel)' }));
    expect(await screen.findByText('Downloaded gst-summary-2026-12-24.xlsx.')).toBeInTheDocument();
    expect(backend.calls('GET /exports/gst-summary.xlsx')[0].params).toEqual({ months: 12 });
    expect(clickSpy).toHaveBeenCalled();
  });

  test('invoices screen exports with the filters on screen', async () => {
    backend.on('GET /invoices', listHandler([invoiceSummary({ status: 'verified' })]));
    backend.on('GET /exports/invoices.xlsx', xlsx('invoices-2026-12-24.xlsx'));
    const { user } = await renderSignedIn(backend, '/invoices?status=verified&search=sharma');
    await user.click(await screen.findByRole('button', { name: 'Export list to Excel' }));
    expect(await screen.findByText('Downloaded invoices-2026-12-24.xlsx.')).toBeInTheDocument();
    expect(backend.calls('GET /exports/invoices.xlsx')[0].params).toEqual({ status: 'verified', search: 'sharma' });
  });

  test('a failed export is explained', async () => {
    backend.on('GET /exports/gst-summary.xlsx', () => ({ status: 403, data: { error: { code: 'FORBIDDEN', message: 'You do not have permission' } } }));
    const { user } = await renderSignedIn(backend, '/');
    await user.click(await screen.findByRole('button', { name: 'GST summary (Excel)' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Export failed: You do not have permission');
  });
});
