import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import TextField from '../../components/ui/TextField';
import Button from '../../components/ui/Button';
import Alert from '../../components/ui/Alert';
import Spinner from '../../components/ui/Spinner';
import StatTile from '../../components/dashboard/StatTile';
import { Loading, LoadError, Card } from '../../components/ui/LoadState';
import { StatusBadge, PaymentBadge } from '../../components/invoices/StatusBadges';
import { getVendor, updateVendor } from '../../api/vendors';
import { toApiError, fieldErrorsFrom } from '../../api/client';
import { useApiData } from '../../hooks/useApiData';
import { formatINR, formatDate } from '../../utils/format';

const FIELDS = [['name', 'Name'], ['gstin', 'GSTIN'], ['address', 'Address'], ['email', 'Email'], ['phone', 'Phone']];

/** GET /api/vendors/:id (stats + their invoices) and PUT /api/vendors/:id (contact details). */
export default function VendorDetailPage() {
  const { id } = useParams();
  const { data, error, loading, reload, setData } = useApiData((signal) => getVendor(id, { signal }), [id]);
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState({});
  const [banner, setBanner] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) setForm(Object.fromEntries(FIELDS.map(([k]) => [k, data.vendor[k] || ''])));
  }, [data]);

  if (loading && !data) return <Loading label="Loading vendor…" />;
  if (error && !data) {
    return (
      <div className="space-y-4">
        <Back />
        {error.status === 404 ? <LoadError error={{ message: 'It may have been removed, or the link is wrong.' }} title="Vendor not found" /> : <LoadError error={error} onRetry={reload} title="Could not load this vendor" />}
      </div>
    );
  }

  const { vendor, stats, invoices } = data;
  const dirty = form && FIELDS.some(([k]) => (form[k] || '') !== (vendor[k] || ''));

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setBanner(null);
    try {
      const body = Object.fromEntries(FIELDS.map(([k]) => [k, form[k].trim()]).filter(([k, v]) => v !== (vendor[k] || '')));
      if (body.name === '') throw Object.assign(new Error(), { local: true });
      const updated = await updateVendor(id, body);
      setData((d) => ({ ...d, vendor: { ...d.vendor, ...updated } }));
      setErrors({});
      setBanner({ type: 'success', message: 'Vendor details saved.' });
    } catch (err) {
      if (err.local) {
        setErrors({ name: 'Name is required' });
      } else {
        const apiError = toApiError(err);
        setErrors(fieldErrorsFrom(apiError));
        setBanner({ type: 'error', message: apiError.message });
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <Back />
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{vendor.name}</h1>
        {vendor.gstin && <p className="mt-1 font-mono text-sm text-slate-600">{vendor.gstin}</p>}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Invoiced" value={formatINR(stats.totalInvoiced, { whole: true })} sub={`${stats.invoiceCount} verified invoices`} tone="brand" />
        <StatTile label="Paid" value={formatINR(stats.totalPaid, { whole: true })} tone="success" />
        <StatTile label="Outstanding" value={formatINR(stats.outstanding, { whole: true })} tone="warning" />
        <StatTile label="Overdue invoices" value={String(stats.overdueCount)} tone={stats.overdueCount ? 'danger' : 'neutral'} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card title="Invoices" className="lg:col-span-2" bodyClassName="p-0">
          {invoices.length === 0 ? <p className="p-6 text-sm text-slate-600">No invoices linked yet.</p> : (
            <ul className="divide-y divide-slate-100">
              {invoices.map((inv) => (
                <li key={inv._id}>
                  <Link to={`/invoices/${inv._id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm hover:bg-slate-50 sm:px-6">
                    <span className="min-w-0">
                      <span className="block font-medium text-slate-900">{inv.data?.invoiceNumber || 'Invoice'}</span>
                      <span className="text-xs text-slate-500">Dated {formatDate(inv.data?.invoiceDate)}{inv.data?.dueDate ? ` · due ${formatDate(inv.data.dueDate)}` : ''}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <StatusBadge status={inv.status} />
                      {inv.status === 'verified' && <PaymentBadge status={inv.paymentStatus} />}
                      <span className="font-medium tabular-nums">{formatINR(inv.data?.grandTotal)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Contact details">
          {form && (
            <form noValidate onSubmit={save} className="space-y-4">
              {banner && <Alert type={banner.type}>{banner.message}</Alert>}
              {FIELDS.map(([k, label]) => (
                <TextField key={k} id={`vendor-${k}`} label={label} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} error={errors[k]} disabled={saving} />
              ))}
              <Button type="submit" disabled={!dirty || saving}>{saving ? <><Spinner /> Saving…</> : 'Save details'}</Button>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}

function Back() {
  return <Link to="/vendors" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> All vendors</Link>;
}
