import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { IndianRupee, Plus, Trash2 } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import Button from '../../components/ui/Button';
import TextField from '../../components/ui/TextField';
import SelectField from '../../components/ui/SelectField';
import DateField from '../../components/ui/DateField';
import Alert from '../../components/ui/Alert';
import Modal from '../../components/ui/Modal';
import Spinner from '../../components/ui/Spinner';
import EmptyState from '../../components/ui/EmptyState';
import Pagination from '../../components/ui/Pagination';
import { Loading, LoadError, Card } from '../../components/ui/LoadState';
import { listPayments, createPayment, deletePayment, PAYMENT_METHODS, methodLabel } from '../../api/payments';
import { listInvoices } from '../../api/invoices';
import { toApiError, fieldErrorsFrom } from '../../api/client';
import { useApiData } from '../../hooks/useApiData';
import { useAuth } from '../../auth/useAuth';
import { formatINR, formatDate, parseRupees } from '../../utils/format';

const LIMIT = 20;
const todayISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()); // YYYY-MM-DD in India

/**
 * GET /api/payments (filters: method, date range) · POST /api/payments · DELETE /api/payments/:id (owner).
 * "Record payment" lists verified invoices that still have a balance. /payments?record=<invoiceId> opens
 * the form for that invoice (linked from the review screen).
 */
export default function PaymentsPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const filters = { method: params.get('method') || '', dateFrom: params.get('dateFrom') || '', dateTo: params.get('dateTo') || '' };
  const page = Math.max(1, Number(params.get('page')) || 1);
  const key = JSON.stringify({ ...filters, page });
  const { data, error, loading, reload } = useApiData((signal) => listPayments({ ...filters, page, limit: LIMIT }, { signal }), [key]);
  const [recording, setRecording] = useState(Boolean(params.get('record')));
  const [banner, setBanner] = useState(null);
  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  function set(k, v) {
    setParams((prev) => {
      const n = new URLSearchParams(prev);
      if (v) n.set(k, v); else n.delete(k);
      if (k !== 'page') n.delete('page');
      return n;
    });
  }

  async function confirmDelete() {
    setDeleting(true);
    try {
      await deletePayment(toDelete.id);
      setBanner({ type: 'success', message: `Payment of ${formatINR(toDelete.amount)} deleted. The invoice balance was restored.` });
      setToDelete(null);
      reload({ quiet: true });
    } catch (err) {
      setBanner({ type: 'error', message: toApiError(err).message });
      setToDelete(null);
    } finally {
      setDeleting(false);
    }
  }

  const items = data?.items || [];
  const hasFilters = Boolean(filters.method || filters.dateFrom || filters.dateTo);
  const canDelete = user?.role === 'owner';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments"
        description="Payments you made to vendors against verified invoices. Partial payments are supported."
        actions={!recording && <Button onClick={() => setRecording(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Record payment</Button>}
      />
      {banner && <Alert type={banner.type}>{banner.message}</Alert>}
      {recording && (
        <RecordPayment
          preselect={params.get('record')}
          onCancel={() => { setRecording(false); set('record', ''); }}
          onDone={(res) => {
            setRecording(false);
            set('record', '');
            setBanner({ type: 'success', message: `Payment of ${formatINR(res.payment.amount)} recorded for ${res.payment.invoiceNumber}. Remaining balance: ${formatINR(res.invoice.balance)}.` });
            reload({ quiet: true });
          }}
        />
      )}

      <form aria-label="Filter payments" onSubmit={(e) => e.preventDefault()} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-3">
        <SelectField id="p-method" label="Method" options={[{ value: '', label: 'All methods' }, ...PAYMENT_METHODS]} value={filters.method} onChange={(e) => set('method', e.target.value)} />
        <DateField id="p-from" label="Paid from" value={filters.dateFrom || null} onChange={(v) => set('dateFrom', v)} />
        <DateField id="p-to" label="Paid to" value={filters.dateTo || null} onChange={(v) => set('dateTo', v)} />
      </form>

      {loading && !data && <Loading label="Loading payments…" />}
      {error && !data && <LoadError error={error} onRetry={reload} title="Could not load payments" />}
      {data && items.length === 0 && (
        <EmptyState icon={IndianRupee} title={hasFilters ? 'No payments match these filters' : 'No payments recorded yet'} description={hasFilters ? undefined : 'Record a payment when you pay a vendor. Invoices then show as part paid or paid.'} />
      )}
      {items.length > 0 && (
        <Card title={`Total shown: ${formatINR(data.totalAmount)}`} bodyClassName="p-0">
          <ul className="divide-y divide-slate-100">
            {items.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm sm:px-6">
                <div className="min-w-0">
                  <Link to={`/invoices/${p.invoiceId}`} className="font-medium text-brand-700 hover:underline">{p.invoiceNumber || 'Invoice'}</Link>
                  <span className="text-slate-600"> · {p.vendorName || 'Unknown vendor'}</span>
                  <p className="text-xs text-slate-500">
                    Paid {formatDate(p.paidOn)} by {methodLabel(p.method)}{p.reference ? ` · ref ${p.reference}` : ''}{p.recordedBy ? ` · recorded by ${p.recordedBy}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold tabular-nums">{formatINR(p.amount)}</span>
                  {canDelete && (
                    <Button variant="ghost" size="sm" aria-label={`Delete payment of ${formatINR(p.amount)} for ${p.invoiceNumber || 'invoice'}`} onClick={() => setToDelete(p)}>
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {data && <Pagination page={page} pages={data.pagination.pages} total={data.pagination.total} limit={LIMIT} onChange={(p) => set('page', p > 1 ? String(p) : '')} label="Payment pages" />}

      <Modal
        open={Boolean(toDelete)}
        title="Delete this payment?"
        onClose={() => setToDelete(null)}
        footer={<><Button variant="secondary" onClick={() => setToDelete(null)}>Cancel</Button><Button variant="danger" onClick={confirmDelete} disabled={deleting}>{deleting ? <><Spinner /> Deleting…</> : 'Delete payment'}</Button></>}
      >
        <p>{toDelete && `${formatINR(toDelete.amount)} paid on ${formatDate(toDelete.paidOn)} for ${toDelete.invoiceNumber}.`} The invoice balance goes back up by this amount.</p>
      </Modal>
    </div>
  );
}

/** Verified invoices with money still owed (unpaid + part paid), soonest due first. */
async function payableInvoices(signal) {
  const [unpaid, partial] = await Promise.all([
    listInvoices({ paymentStatus: 'unpaid', sort: 'dueDate', limit: 100 }, { signal }),
    listInvoices({ paymentStatus: 'partially_paid', sort: 'dueDate', limit: 100 }, { signal }),
  ]);
  return [...partial.items, ...unpaid.items].filter((i) => i.balance > 0)
    .sort((a, b) => String(a.dueDate || '9').localeCompare(String(b.dueDate || '9')));
}

function RecordPayment({ preselect, onCancel, onDone }) {
  const { data: invoices, error, loading, reload } = useApiData((signal) => payableInvoices(signal), []);
  const [values, setValues] = useState({ invoiceId: preselect || '', amount: '', paidOn: todayISO(), method: 'bank_transfer', reference: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);
  const selected = useMemo(() => invoices?.find((i) => i.id === values.invoiceId), [invoices, values.invoiceId]);
  const update = (k) => (e) => { setValues((v) => ({ ...v, [k]: e.target.value })); setErrors((er) => ({ ...er, [k]: undefined })); };

  async function submit(e) {
    e.preventDefault();
    setFormError(null);
    const found = {};
    if (!values.invoiceId) found.invoiceId = 'Choose an invoice';
    const amt = parseRupees(values.amount);
    if (amt.error) found.amount = amt.error;
    else if (!amt.value) found.amount = 'Enter the amount paid';
    else if (selected && amt.value > selected.balance) found.amount = `More than the balance (${formatINR(selected.balance)})`;
    if (!values.paidOn) found.paidOn = 'Enter the payment date';
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      const body = { invoiceId: values.invoiceId, amount: amt.value, paidOn: values.paidOn, method: values.method };
      if (values.reference.trim()) body.reference = values.reference.trim();
      onDone(await createPayment(body));
    } catch (err) {
      const apiError = toApiError(err);
      setErrors(fieldErrorsFrom(apiError));
      setFormError(apiError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card title="Record a payment">
      {loading && !invoices && <Loading label="Loading unpaid invoices…" />}
      {error && !invoices && <LoadError error={error} onRetry={reload} title="Could not load unpaid invoices" />}
      {invoices && invoices.length === 0 && <p className="text-sm text-slate-600">No verified invoice has a balance to pay. <Button variant="ghost" size="sm" onClick={onCancel}>Close</Button></p>}
      {invoices && invoices.length > 0 && (
        <form noValidate onSubmit={submit} className="space-y-4">
          {formError && <Alert type="error">{formError}</Alert>}
          <SelectField
            id="pay-invoice"
            label="Invoice"
            value={values.invoiceId}
            onChange={update('invoiceId')}
            error={errors.invoiceId}
            options={[{ value: '', label: 'Choose an invoice…' }, ...invoices.map((i) => ({ value: i.id, label: `${i.invoiceNumber || 'Invoice'} · ${i.vendorName || 'vendor'} · balance ${formatINR(i.balance)}${i.dueDate ? ` · due ${formatDate(i.dueDate)}` : ''}` }))]}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField
              id="pay-amount"
              label="Amount (₹)"
              inputMode="decimal"
              value={values.amount}
              onChange={update('amount')}
              error={errors.amount}
              hint={selected ? `Balance ${formatINR(selected.balance)}` : undefined}
              trailing={selected && <Button variant="ghost" size="sm" onClick={() => setValues((v) => ({ ...v, amount: (selected.balance / 100).toFixed(2) }))}>Full</Button>}
            />
            <DateField id="pay-date" label="Paid on" value={values.paidOn} onChange={(v) => setValues((s) => ({ ...s, paidOn: v || '' }))} error={errors.paidOn} />
            <SelectField id="pay-method" label="Method" options={PAYMENT_METHODS} value={values.method} onChange={update('method')} />
            <TextField id="pay-ref" label="Reference (optional)" placeholder="UTR, cheque no." value={values.reference} onChange={update('reference')} maxLength={100} />
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onCancel} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? <><Spinner /> Saving…</> : 'Save payment'}</Button>
          </div>
        </form>
      )}
    </Card>
  );
}
