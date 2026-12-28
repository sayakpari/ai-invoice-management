/** Invoices screen: list, filters, pagination, upload. Fake backend: test/fakeBackend.js. */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor, fireEvent } from '@testing-library/react';
import { installFakeBackend } from '../../test/fakeBackend';
import { renderSignedIn } from '../../test/renderApp';
import { invoiceSummary, listHandler } from '../../test/invoiceFixtures';
import { getBackendHealth } from '../../api/system';

vi.mock('../../api/system', () => ({ getBackendHealth: vi.fn() }));

let backend;
beforeEach(() => {
  backend = installFakeBackend();
  vi.mocked(getBackendHealth).mockResolvedValue({ status: 'ok', db: 'connected' });
});

const lastListParams = () => backend.calls('GET /invoices').at(-1).params;
const table = () => screen.getByRole('table');

describe('invoice list', () => {
  test('shows invoices with Indian amounts and dates, status and a link to review', async () => {
    const inv = invoiceSummary({ id: 'a1', invoiceNumber: 'ST/2026/042', grandTotal: 11800050, invoiceDate: '2026-03-05T00:00:00.000Z', status: 'review_required' });
    backend.on('GET /invoices', listHandler([inv, invoiceSummary({ status: 'verified', paymentStatus: 'overdue' })]));
    await renderSignedIn(backend, '/invoices');

    const row = (await screen.findAllByRole('row')).find((r) => r.textContent.includes('ST/2026/042'));
    expect(within(row).getByText('₹1,18,000.50')).toBeInTheDocument();
    expect(within(row).getByText('05/03/2026')).toBeInTheDocument();
    expect(within(row).getByText('Needs review')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'ST/2026/042' })).toHaveAttribute('href', '/invoices/a1');
    expect(within(table()).getByText('Overdue')).toBeInTheDocument();
    expect(lastListParams()).toMatchObject({ page: 1, limit: 20, sort: '-createdAt' });
  });

  test('empty state when there are no invoices yet', async () => {
    backend.on('GET /invoices', listHandler([]));
    await renderSignedIn(backend, '/invoices');
    expect(await screen.findByText('No invoices yet')).toBeInTheDocument();
  });

  test('error state with a working "Try again"', async () => {
    backend.on('GET /invoices', () => 'NETWORK_ERROR');
    const { user } = await renderSignedIn(backend, '/invoices');
    expect(await screen.findByText('Could not load invoices')).toBeInTheDocument();
    backend.on('GET /invoices', listHandler([invoiceSummary({ invoiceNumber: 'BACK-1' })]));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect((await screen.findAllByText('BACK-1')).length).toBeGreaterThan(0);
  });

  test('filters go into the URL and the request, and reset to page 1', async () => {
    backend.on('GET /invoices', listHandler([invoiceSummary({ status: 'failed', invoiceNumber: 'F-1' }), invoiceSummary({ invoiceNumber: 'R-1' })]));
    const { user, router } = await renderSignedIn(backend, '/invoices?page=2');
    await user.selectOptions(await screen.findByLabelText('Status'), 'failed');
    await waitFor(() => expect(lastListParams()).toMatchObject({ status: 'failed', page: 1 }));
    expect(router.state.location.search).toBe('?status=failed');
    expect((await screen.findAllByText('F-1')).length).toBeGreaterThan(0);
    expect(screen.queryAllByText('R-1')).toHaveLength(0);

    await user.type(screen.getByLabelText('Invoice date from', { selector: 'input' }), '01/11/2026');
    await waitFor(() => expect(lastListParams()).toMatchObject({ dateFrom: '2026-11-01' }));

    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]);
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  test('an impossible date in a filter is explained and not sent', async () => {
    backend.on('GET /invoices', listHandler([invoiceSummary()]));
    const { user } = await renderSignedIn(backend, '/invoices');
    await user.type(await screen.findByLabelText('Invoice date to', { selector: 'input' }), '31/02/2026');
    expect(await screen.findByText('This date does not exist')).toBeInTheDocument();
    expect(lastListParams().dateTo).toBeUndefined();
  });

  test('"Clear filters" after a search does not bring the other filters back', async () => {
    backend.on('GET /invoices', listHandler([invoiceSummary()]));
    const { user, router } = await renderSignedIn(backend, '/invoices?paymentStatus=overdue&search=Pretend');
    await user.click((await screen.findAllByRole('button', { name: 'Clear filters' }))[0]);
    await new Promise((r) => { setTimeout(r, 500); }); // longer than the search pause
    expect(router.state.location.search).toBe('');
    expect(screen.getByLabelText('Search')).toHaveValue('');
  });

  test('a filter chosen right after typing a search is kept', async () => {
    backend.on('GET /invoices', listHandler([invoiceSummary()]));
    const { user } = await renderSignedIn(backend, '/invoices');
    await user.type(await screen.findByLabelText('Search'), 'abc');
    await user.selectOptions(screen.getByLabelText('Status'), 'verified');
    await waitFor(() => expect(lastListParams()).toMatchObject({ search: 'abc', status: 'verified' }));
  });

  test('search is sent after typing stops', async () => {
    backend.on('GET /invoices', listHandler([invoiceSummary({ vendorName: 'Kaveri Foods' }), invoiceSummary({ vendorName: 'Sharma Traders' })]));
    const { user } = await renderSignedIn(backend, '/invoices');
    await user.type(await screen.findByRole('searchbox', { name: 'Search' }), 'kaveri');
    await waitFor(() => expect(lastListParams().search).toBe('kaveri'));
    await waitFor(() => expect(within(table()).queryByText('Sharma Traders')).not.toBeInTheDocument());
  });

  test('pagination moves between pages', async () => {
    const many = Array.from({ length: 25 }, (_, i) => invoiceSummary({ invoiceNumber: `P-${i + 1}` }));
    backend.on('GET /invoices', listHandler(many));
    const { user } = await renderSignedIn(backend, '/invoices');
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Next/ }));
    expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument();
    expect(lastListParams().page).toBe(2);
    expect(within(table()).getByText('P-21')).toBeInTheDocument();
  });

  test('an invoice still being read refreshes by itself until it is ready', async () => {
    let status = 'processing';
    backend.on('GET /invoices', listHandler(() => [invoiceSummary({ id: 'p1', invoiceNumber: 'POLL-1', status })]));
    await renderSignedIn(backend, '/invoices');
    expect(await within(await screen.findByRole('table')).findByText('Reading…')).toBeInTheDocument();
    status = 'review_required';
    await waitFor(() => expect(within(table()).getByText('Needs review')).toBeInTheDocument(), { timeout: 6000 });
  }, 10000);
});

describe('upload', () => {
  const pdf = (name = 'bill.pdf', size = 2000) => new File([new Uint8Array(size)], name, { type: 'application/pdf' });
  const input = () => screen.getByLabelText('Choose invoice files');

  test('shows progress, then success with a link, and refreshes the list', async () => {
    backend.on('GET /invoices', listHandler([]));
    let release;
    backend.on('POST /invoices/upload', async ({ config, body }) => {
      expect(body).toBeInstanceOf(FormData);
      expect(body.get('file').name).toBe('bill.pdf');
      config.onUploadProgress({ loaded: 40, total: 100 });
      await new Promise((r) => { release = r; });
      return { status: 201, data: invoiceSummary({ id: 'new1', status: 'processing' }) };
    });
    await renderSignedIn(backend, '/invoices');
    await screen.findByText('No invoices yet');
    const listCallsBefore = backend.calls('GET /invoices').length;

    fireEvent.change(input(), { target: { files: [pdf()] } });
    const bar = await screen.findByRole('progressbar', { name: 'Uploading bill.pdf' });
    await waitFor(() => expect(bar).toHaveAttribute('aria-valuenow', '40'));
    expect(screen.getByText(/Uploading 40%/)).toBeInTheDocument();

    release();
    expect(await screen.findByText(/Uploaded — the AI is reading it/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/invoices/new1');
    await waitFor(() => expect(backend.calls('GET /invoices').length).toBeGreaterThan(listCallsBefore));
  });

  test('an AI reading limit: the file is saved, the reason is shown and it can be opened to type it in', async () => {
    backend.on('GET /invoices', listHandler([]));
    backend.on('POST /invoices/upload', () => ({ status: 201, data: invoiceSummary({ id: 'lim1', status: 'failed', processingError: 'AI reading limit reached: 50 documents a day for your business. Try again tomorrow.' }) }));
    await renderSignedIn(backend, '/invoices');
    await screen.findByText('No invoices yet');
    fireEvent.change(input(), { target: { files: [pdf()] } });
    expect(await screen.findByText(/Saved, but not read by the AI. AI reading limit reached: 50 documents a day.*type the details in/)).toBeInTheDocument();
    expect(screen.queryByText(/the AI is reading it/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/invoices/lim1');
  });

  test('wrong type and too-large files are refused before upload, with a clear reason', async () => {
    backend.on('GET /invoices', listHandler([]));
    await renderSignedIn(backend, '/invoices');
    await screen.findByText('No invoices yet');
    fireEvent.change(input(), { target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' }), pdf('huge.pdf', 11 * 1024 * 1024)] } });
    expect(await screen.findByText('Only PDF, JPG and PNG files can be uploaded.')).toBeInTheDocument();
    expect(screen.getByText('This file is larger than 10 MB.')).toBeInTheDocument();
    expect(backend.calls('POST /invoices/upload')).toHaveLength(0);
  });

  test('a backend rejection is shown on that file only; other files still upload', async () => {
    backend.on('GET /invoices', listHandler([]));
    backend.on('POST /invoices/upload', ({ body }) => (body.get('file').name === 'bad.pdf'
      ? { status: 400, data: { error: { code: 'UNSUPPORTED_FILE', message: 'File content is not a valid PDF, JPEG or PNG' } } }
      : { status: 201, data: invoiceSummary({ status: 'processing' }) }));
    await renderSignedIn(backend, '/invoices');
    await screen.findByText('No invoices yet');
    fireEvent.change(input(), { target: { files: [pdf('bad.pdf'), pdf('good.pdf')] } });
    expect(await screen.findByText('File content is not a valid PDF, JPEG or PNG')).toBeInTheDocument();
    expect(await screen.findByText(/Uploaded — the AI is reading it/)).toBeInTheDocument();
    expect(backend.calls('POST /invoices/upload')).toHaveLength(2);
  });

  test('the file picker is reachable with the keyboard', async () => {
    backend.on('GET /invoices', listHandler([]));
    await renderSignedIn(backend, '/invoices');
    const btn = await screen.findByRole('button', { name: 'Choose files' });
    const click = vi.spyOn(input(), 'click');
    btn.focus();
    fireEvent.click(btn);
    expect(click).toHaveBeenCalled();
  });
});
