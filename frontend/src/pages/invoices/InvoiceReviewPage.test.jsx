/** Review screen. The fake invoice below behaves like backend/src/services/invoiceService.js (version checks, warnings). */
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import { installFakeBackend } from '../../test/fakeBackend';
import { renderSignedIn } from '../../test/renderApp';
import { invoiceDetail, listHandler } from '../../test/invoiceFixtures';
import { getBackendHealth } from '../../api/system';

vi.mock('../../api/system', () => ({ getBackendHealth: vi.fn() }));

let backend;
let inv;

function installInvoice(detail) {
  inv = detail;
  backend.on('GET /invoices', listHandler(() => [inv]));
  backend.on('GET /invoices/:id', ({ id }) => (id === inv.id ? { status: 200, data: structuredClone(inv) } : { status: 404, data: { error: { code: 'NOT_FOUND', message: 'Invoice not found' } } }));
  backend.on('GET /invoices/:id/document', () => ({ status: 200, data: new Blob(['%PDF-1.4'], { type: 'application/pdf' }) }));
  backend.on('PUT /invoices/:id', ({ body }) => {
    if (body.version !== inv.version) return { status: 409, data: { error: { code: 'CONFLICT', message: 'This invoice was modified by someone else. Reload and try again.' } } };
    inv = { ...inv, data: { ...inv.data, ...body.data }, version: inv.version + 1, status: inv.status === 'failed' ? 'review_required' : inv.status };
    return { status: 200, data: structuredClone(inv) };
  });
  backend.on('POST /invoices/:id/verify', ({ body }) => {
    if (body.version !== inv.version) return { status: 409, data: { error: { code: 'CONFLICT', message: 'This invoice was modified by someone else. Reload and try again.' } } };
    if (inv.duplicate.status !== 'none' && !body.acknowledgeDuplicate) {
      return { status: 409, data: { error: { code: 'DUPLICATE_WARNING', message: 'This invoice looks like a possible duplicate of an existing invoice. Confirm to verify anyway.', details: inv.duplicate.candidates } } };
    }
    if (inv.validation.status === 'errors' && !body.acknowledgeValidation) {
      return { status: 409, data: { error: { code: 'VALIDATION_WARNING', message: 'GST validation found errors. Correct them or confirm to verify anyway.', details: inv.validation.issues } } };
    }
    inv = { ...inv, status: 'verified', paymentStatus: 'unpaid', verifiedAt: '2026-12-24T05:00:00.000Z', version: inv.version + 1 };
    return { status: 200, data: structuredClone(inv) };
  });
  backend.on('POST /invoices/:id/reject', ({ body }) => {
    inv = { ...inv, status: 'rejected', rejectedReason: body.reason || null, version: inv.version + 1 };
    return { status: 200, data: structuredClone(inv) };
  });
}

beforeEach(() => {
  backend = installFakeBackend();
  vi.mocked(getBackendHealth).mockResolvedValue({ status: 'ok', db: 'connected' });
  URL.createObjectURL = vi.fn(() => 'blob:fake-document');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  delete URL.createObjectURL;
  delete URL.revokeObjectURL;
});

const field = (label) => screen.getByLabelText(label, { selector: 'input' });
const open = async (detail = invoiceDetail({ id: 'r1' })) => {
  installInvoice(detail);
  const result = await renderSignedIn(backend, `/invoices/${detail.id}`);
  await screen.findByRole('form', { name: 'Invoice details' });
  return result;
};

describe('review screen', () => {
  test('shows the document beside the extracted fields, in Indian formats', async () => {
    await open();
    expect(await screen.findByTitle('Invoice document')).toHaveAttribute('src', 'blob:fake-document');
    expect(screen.getByRole('link', { name: /Open in a new tab/ })).toBeInTheDocument();
    expect(field('Vendor name')).toHaveValue('Sharma Traders');
    expect(field('Vendor GSTIN')).toHaveValue('27AAPFU0939F1ZV');
    expect(field('Invoice date')).toHaveValue('01/11/2026');
    expect(field('Grand total')).toHaveValue('11800.00');
    expect(field('Item 1 Quantity')).toHaveValue('100');
    expect(screen.getByText(/Matches the grand total/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'ST/2026/001' })).toBeInTheDocument();
  });

  test('warns about low confidence, duplicates and GST/totals errors next to the fields', async () => {
    await open(invoiceDetail({
      id: 'r2',
      extraction: { confidence: 0.55, fieldConfidence: { 'vendor.gstin': 0.4, grandTotal: 0.9 }, uncertainFields: ['vendor.gstin'] },
      duplicate: { status: 'possible', candidates: [{ invoiceId: 'other1', invoiceNumber: 'ST/2026/0O1', vendorName: 'Sharma Traders', score: 0.86, matchedFields: ['vendorGstin', 'grandTotal'] }] },
      validation: { status: 'errors', issues: [{ code: 'TOTAL_MISMATCH', severity: 'error', category: 'arithmetic', field: 'grandTotal', message: 'Grand total ₹11,800.00 does not match the computed total ₹12,000.00.' }] },
    }));
    const warnings = screen.getByLabelText('Review warnings');
    expect(within(warnings).getByText('Possible duplicate')).toBeInTheDocument();
    expect(within(warnings).getByRole('link', { name: 'ST/2026/0O1' })).toHaveAttribute('href', '/invoices/other1');
    expect(within(warnings).getByText(/Low AI confidence \(55%\)/)).toBeInTheDocument();
    expect(within(warnings).getByText(/Compare these with the document: Vendor GSTIN/)).toBeInTheDocument();
    expect(within(warnings).getByText(/1 error/)).toBeInTheDocument();
    // Field-level notes are linked to the inputs for screen readers.
    expect(field('Vendor GSTIN')).toHaveAccessibleDescription(/AI unsure \(40%\)/);
    expect(field('Grand total')).toHaveAccessibleDescription(/does not match the computed total/);
  });

  test('edits are saved as exact paise and DD/MM/YYYY becomes YYYY-MM-DD, with the version', async () => {
    const { user } = await open();
    await user.clear(field('Grand total'));
    await user.type(field('Grand total'), '11,800.50');
    await user.clear(field('Due date'));
    await user.type(field('Due date'), '15/12/2026');
    expect(screen.getByText('You have unsaved changes')).toBeInTheDocument();
    expect(screen.getByText(/Grand total differs by ₹0.50 \(rounding\)/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Changes saved/)).toBeInTheDocument();
    const put = backend.calls('PUT /invoices/r1')[0].body;
    expect(put.version).toBe(1);
    expect(put.data.grandTotal).toBe(1180050);
    expect(put.data.dueDate).toBe('2026-12-15');
    expect(put.data.items[0].unitPrice).toBe(10000);
    expect(screen.queryByText('You have unsaved changes')).not.toBeInTheDocument();
  });

  test('invalid input is shown on the field and nothing is sent', async () => {
    const { user } = await open();
    await user.clear(field('Vendor GSTIN'));
    await user.type(field('Vendor GSTIN'), '27ABC');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/GSTIN must be 15 characters/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Fix this field first: Vendor GSTIN');
    expect(field('Vendor GSTIN')).toHaveFocus();
    expect(backend.calls('PUT /invoices/r1')).toHaveLength(0);
  });

  test('line items can be added and removed', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Add item' }));
    await user.type(field('Item 2 Description'), 'Transport');
    await user.type(field('Item 2 Line total (₹)'), '500');
    await user.click(screen.getByRole('button', { name: 'Remove item 1' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/Changes saved/);
    const items = backend.calls('PUT /invoices/r1')[0].body.data.items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ description: 'Transport', lineTotal: 50000 });
  });

  test('a duplicate warning must be confirmed before verifying', async () => {
    const { user } = await open(invoiceDetail({
      id: 'r3',
      duplicate: { status: 'exact', candidates: [{ invoiceId: 'old', invoiceNumber: 'ST/2026/001', vendorName: 'Sharma Traders', score: 1, matchedFields: ['invoiceNumber', 'vendorGstin'] }] },
    }));
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    const dialog = await screen.findByRole('dialog', { name: 'Verify a possible duplicate?' });
    expect(within(dialog).getByText(/ST\/2026\/001 from Sharma Traders/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Go back and check' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(inv.status).toBe('review_required');

    await user.click(screen.getByRole('button', { name: 'Verify' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Verify anyway' }));
    expect(await screen.findByText(/Invoice verified/)).toBeInTheDocument();
    expect(backend.calls('POST /invoices/r3/verify').at(-1).body).toMatchObject({ acknowledgeDuplicate: true });
    expect(screen.queryByRole('button', { name: 'Verify' })).not.toBeInTheDocument();
  });

  test('GST validation errors must be confirmed too', async () => {
    const { user } = await open(invoiceDetail({
      id: 'r4',
      validation: { status: 'errors', issues: [{ code: 'CGST_SGST_UNEQUAL', severity: 'error', category: 'arithmetic', field: 'cgst', message: 'CGST and SGST must be equal.' }] },
    }));
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    const dialog = await screen.findByRole('dialog', { name: 'Verify with GST errors?' });
    expect(within(dialog).getByText('CGST and SGST must be equal.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Verify anyway' }));
    expect(await screen.findByText(/Invoice verified/)).toBeInTheDocument();
    expect(backend.calls('POST /invoices/r4/verify').at(-1).body).toMatchObject({ acknowledgeValidation: true });
  });

  test('a GST check that cannot run must be confirmed, and the page waits long enough for it', async () => {
    let timeout;
    const { user } = await open(invoiceDetail({ id: 'r7', validation: { status: 'unavailable', issues: [] } }));
    expect(screen.getByText(/It runs again when you verify/)).toBeInTheDocument();
    backend.on('POST /invoices/:id/verify', async ({ body, config }) => {
      timeout = config.timeout;
      await new Promise((r) => { setTimeout(r, 50); });
      if (!body.acknowledgeUnavailable) return { status: 409, data: { error: { code: 'VALIDATION_UNAVAILABLE', message: 'The GST check could not run because the AI service did not answer.' } } };
      inv = { ...inv, status: 'verified', paymentStatus: 'unpaid', version: inv.version + 1 };
      return { status: 200, data: structuredClone(inv) };
    });
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(screen.getByText(/can take up to 90 seconds/)).toBeInTheDocument();
    const dialog = await screen.findByRole('dialog', { name: 'Verify without a GST check?' });
    expect(timeout).toBeGreaterThan(90000 + 15000);
    expect(inv.status).toBe('review_required');
    await user.click(within(dialog).getByRole('button', { name: 'Verify anyway' }));
    expect(await screen.findByText(/Invoice verified/)).toBeInTheDocument();
    expect(backend.calls('POST /invoices/r7/verify').at(-1).body).toMatchObject({ acknowledgeUnavailable: true });
  });

  test('an edit that causes GST errors on a verified invoice is saved only after confirming', async () => {
    const { user } = await open(invoiceDetail({ id: 'r8', status: 'verified', paymentStatus: 'unpaid', verifiedAt: '2026-12-24T05:00:00.000Z' }));
    backend.on('PUT /invoices/:id', ({ body }) => {
      if (!body.acknowledgeValidation) return { status: 409, data: { error: { code: 'VALIDATION_WARNING', message: 'These changes cause GST errors on a verified invoice.', details: [{ code: 'TOTAL_MISMATCH', severity: 'error', message: 'Grand total differs by ₹700.00' }] } } };
      inv = { ...inv, data: { ...inv.data, ...body.data }, version: inv.version + 1 };
      return { status: 200, data: structuredClone(inv) };
    });
    await user.clear(field('Grand total'));
    await user.type(field('Grand total'), '12500');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save with GST errors?' });
    expect(within(dialog).getByText('Grand total differs by ₹700.00')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Go back and check' }));
    expect(field('Grand total')).toHaveValue('12500'); // the edit is still there, unsaved
    expect(inv.data.grandTotal).toBe(1180000);

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save anyway' }));
    expect(await screen.findByText(/Changes saved/)).toBeInTheDocument();
    expect(inv.data.grandTotal).toBe(1250000);
  });

  test('"Save and verify" saves the edits first, then verifies', async () => {
    const { user } = await open();
    await user.clear(field('Invoice number'));
    await user.type(field('Invoice number'), 'ST/2026/099');
    await user.click(screen.getByRole('button', { name: 'Save and verify' }));
    expect(await screen.findByText(/Invoice verified/)).toBeInTheDocument();
    const order = backend.requests.filter((r) => /^(PUT|POST) \/invoices\/r1/.test(r.key)).map((r) => r.key);
    expect(order).toEqual(['PUT /invoices/r1', 'POST /invoices/r1/verify']);
    expect(backend.calls('POST /invoices/r1/verify')[0].body.version).toBe(2);
  });

  test('reject asks for an optional reason', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject this invoice?' });
    await user.type(within(dialog).getByLabelText('Reason (optional)'), 'Sent by mistake');
    await user.click(within(dialog).getByRole('button', { name: 'Reject invoice' }));
    expect(await screen.findByText(/Invoice rejected/)).toBeInTheDocument();
    expect(backend.calls('POST /invoices/r1/reject')[0].body).toEqual({ reason: 'Sent by mistake' });
    expect(field('Vendor name')).toBeDisabled();
  });

  test('leaving with unsaved changes asks first', async () => {
    const { user, router } = await open();
    await user.type(field('Vendor name'), ' Pvt Ltd');
    await user.click(screen.getByRole('link', { name: 'All invoices' }));
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    await user.click(within(dialog).getByRole('button', { name: 'Stay on this page' }));
    expect(router.state.location.pathname).toBe('/invoices/r1');
    expect(field('Vendor name')).toHaveValue('Sharma Traders Pvt Ltd');

    await user.click(screen.getByRole('link', { name: 'All invoices' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Leave and discard changes' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/invoices'));
  });

  test('no prompt when there are no changes', async () => {
    const { user, router } = await open();
    await user.click(screen.getByRole('link', { name: 'All invoices' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/invoices'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('someone else saved first: the conflict is explained and edits are kept', async () => {
    const { user } = await open();
    inv = { ...inv, version: 5 }; // another user saved meanwhile
    await user.type(field('Vendor name'), ' & Co');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/modified by someone else.*Your edits are still here/);
    expect(field('Vendor name')).toHaveValue('Sharma Traders & Co');
  });

  test('while the AI is reading, the page waits and then shows the fields', async () => {
    installInvoice(invoiceDetail({ id: 'r5', status: 'processing' }));
    await renderSignedIn(backend, '/invoices/r5');
    expect(await screen.findByText(/The AI is reading this document/)).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Invoice details' })).not.toBeInTheDocument();
    inv = { ...inv, status: 'review_required' };
    expect(await screen.findByRole('form', { name: 'Invoice details' }, { timeout: 6000 })).toBeInTheDocument();
  }, 10000);

  test('a failed extraction can be retried or filled in by hand', async () => {
    backend.on('POST /invoices/:id/reprocess', () => ({ status: 202, data: { id: 'r6', status: 'processing' } }));
    const { user } = await open(invoiceDetail({ id: 'r6', status: 'failed', extraction: { error: 'No readable text was found in the document', method: null } }));
    expect(screen.getByText('The AI could not read this document.')).toBeInTheDocument();
    expect(screen.getByText(/No readable text was found/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Try reading again/ }));
    expect(backend.calls('POST /invoices/r6/reprocess')).toHaveLength(1);
  });

  test('a verified invoice with a balance links to recording a payment for it', async () => {
    await open(invoiceDetail({ id: 'v1', status: 'verified', paymentStatus: 'partially_paid', verifiedAt: '2026-12-24T05:00:00.000Z', amountPaid: 180000, balance: 1000000 }));
    expect(screen.getByRole('link', { name: 'Record a payment' })).toHaveAttribute('href', '/payments?record=v1');
    expect(screen.getByText(/balance ₹10,000.00/)).toBeInTheDocument();
  });

  test('an unknown or other business\'s invoice shows "not found"', async () => {
    installInvoice(invoiceDetail({ id: 'mine' }));
    await renderSignedIn(backend, '/invoices/someone-elses');
    expect(await screen.findByRole('heading', { name: 'Invoice not found' })).toBeInTheDocument();
    expect(screen.getByText(/may have been deleted/)).toBeInTheDocument();
  });
});
