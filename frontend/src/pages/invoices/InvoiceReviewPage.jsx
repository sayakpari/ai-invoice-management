import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import { ArrowLeft, Plus, RefreshCw, Trash2 } from 'lucide-react';
import Button from '../../components/ui/Button';
import TextField from '../../components/ui/TextField';
import Alert from '../../components/ui/Alert';
import Modal from '../../components/ui/Modal';
import Spinner from '../../components/ui/Spinner';
import { Loading, LoadError, Card } from '../../components/ui/LoadState';
import DocumentViewer from '../../components/invoices/DocumentViewer';
import ReviewWarnings, { unsureFields } from '../../components/invoices/ReviewWarnings';
import { StatusBadge, PaymentBadge, isBusy } from '../../components/invoices/StatusBadges';
import {
  toForm, fromForm, quickTotals, issuesByField, fieldLabel, newItem, AMOUNT_FIELDS, ITEM_FIELDS,
} from '../../components/invoices/reviewForm';
import {
  getInvoice, updateInvoice, verifyInvoice, rejectInvoice, reprocessInvoice, deleteInvoice,
} from '../../api/invoices';
import { toApiError } from '../../api/client';
import { useApiData } from '../../hooks/useApiData';
import { useAuth } from '../../auth/useAuth';
import { formatINR, formatDate, formatDateTime, formatPercent } from '../../utils/format';

const POLL_MS = 3000;

/** Backend warnings the user may accept, and the flag that says so. */
const WARNINGS = {
  DUPLICATE_WARNING: { kind: 'duplicate', flag: 'acknowledgeDuplicate' },
  VALIDATION_WARNING: { kind: 'validation', flag: 'acknowledgeValidation' },
  VALIDATION_UNAVAILABLE: { kind: 'unavailable', flag: 'acknowledgeUnavailable' },
};

/** Turn backend validation details ("body.data.vendor.gstin") into form paths ("vendor.gstin"). */
function serverFieldErrors(apiError) {
  const out = {};
  if (!Array.isArray(apiError?.details)) return out;
  for (const d of apiError.details) {
    if (typeof d === 'string') out[d] = 'Required before verifying';
    else if (d?.path) out[String(d.path).replace(/^body\.(data\.)?/, '')] = d.message;
  }
  return out;
}

/**
 * Review one invoice: the document on the left (on top on phones), the extracted fields on the right.
 *
 *   GET  /api/invoices/:id          load (polls while the AI is still reading it)
 *   PUT  /api/invoices/:id          Save   {data, version} — 409 when someone else saved first, or when an edit
 *                                   to a VERIFIED invoice causes GST errors (must be confirmed)
 *   POST /api/invoices/:id/verify   Verify — 409 DUPLICATE_WARNING / VALIDATION_WARNING /
 *                                   VALIDATION_UNAVAILABLE must be confirmed
 *   POST /api/invoices/:id/reject   Reject {reason?}
 *   POST /api/invoices/:id/reprocess, DELETE /api/invoices/:id
 *
 * Unsaved edits are protected: leaving inside the app asks first (useBlocker), and closing or
 * reloading the tab triggers the browser's own warning (beforeunload).
 */
export default function InvoiceReviewPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data: detail, error, loading, reload, setData: setDetail } = useApiData((signal) => getInvoice(id, { signal }), [id]);

  const [form, setForm] = useState(null);
  const [baseline, setBaseline] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [banner, setBanner] = useState(null); // { type, message }
  const [busy, setBusy] = useState(null); // 'save' | 'verify' | 'reject' | 'reprocess' | 'delete'
  const [dialog, setDialog] = useState(null); // { kind: 'duplicate'|'validation'|'unavailable'|'reject'|'delete', … }
  const [rejectReason, setRejectReason] = useState('');
  const skipBlockRef = useRef(false);

  // Load the form from the invoice whenever a NEW version arrives (first load, after save/verify).
  const loadedVersion = useRef(null);
  useEffect(() => {
    if (!detail || isBusy(detail.status)) return;
    const key = `${detail.id}:${detail.version}:${detail.status}`;
    if (loadedVersion.current === key) return;
    loadedVersion.current = key;
    const f = toForm(detail.data);
    setForm(f);
    setBaseline(JSON.stringify(f));
    setFieldErrors({});
  }, [detail]);

  // While the AI is reading the document, check again every few seconds.
  useEffect(() => {
    if (!detail || !isBusy(detail.status)) return undefined;
    const t = setInterval(() => reload({ quiet: true }), POLL_MS);
    return () => clearInterval(t);
  }, [detail, reload]);

  const dirty = form != null && baseline != null && JSON.stringify(form) !== baseline;
  const editable = detail && !isBusy(detail.status) && detail.status !== 'rejected';
  const canDelete = user?.role === 'owner';

  // ---- unsaved changes protection
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !skipBlockRef.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const issueMap = useMemo(() => issuesByField(detail?.validation?.issues), [detail]);
  const unsure = useMemo(() => new Set(unsureFields(detail)), [detail]);
  const conf = useMemo(() => detail?.extraction?.fieldConfidence || {}, [detail]);

  /** Amber note under a field: validation issues for it, and "AI unsure" when relevant. */
  const warningFor = useCallback((path) => {
    const msgs = (issueMap[path] || []).filter((i) => i.severity !== 'info').map((i) => i.message);
    if (unsure.has(path)) msgs.unshift(`AI unsure${conf[path] != null ? ` (${formatPercent(conf[path])})` : ''} — check against the document`);
    return msgs.join(' ') || undefined;
  }, [issueMap, unsure, conf]);

  const set = (path, value) => {
    setForm((f) => {
      const next = structuredClone(f);
      const parts = path.split('.');
      let o = next;
      for (let i = 0; i < parts.length - 1; i += 1) o = o[parts[i]];
      o[parts.at(-1)] = value;
      return next;
    });
    if (fieldErrors[path]) setFieldErrors((e) => ({ ...e, [path]: undefined }));
  };

  const fieldProps = (path, label, extra = {}) => {
    const value = path.split('.').reduce((o, k) => o?.[k], form) ?? '';
    return {
      id: `f-${path.replace(/\./g, '-')}`,
      label,
      value,
      onChange: (e) => set(path, e.target.value),
      error: fieldErrors[path],
      warning: warningFor(path),
      disabled: !editable || Boolean(busy),
      ...extra,
    };
  };

  // ---- actions
  async function save({ quietSuccess = false, ack = {} } = {}) {
    setDialog(null);
    const { data, errors } = fromForm(form);
    if (!data) {
      setFieldErrors(errors);
      setBanner({ type: 'error', message: `Fix ${Object.keys(errors).length === 1 ? 'this field' : 'these fields'} first: ${Object.keys(errors).map(fieldLabel).join(', ')}.` });
      document.getElementById(`f-${Object.keys(errors)[0].replace(/\./g, '-')}`)?.focus();
      return null;
    }
    setBusy('save');
    setBanner(null);
    try {
      const updated = await updateInvoice(id, { data, version: detail.version, ...ack });
      setDetail(updated);
      if (!quietSuccess) setBanner({ type: 'success', message: 'Changes saved. GST and duplicate checks were run again.' });
      return updated;
    } catch (err) {
      const apiError = toApiError(err);
      if (WARNINGS[apiError.code]) {
        setDialog({ action: 'save', kind: WARNINGS[apiError.code].kind, flag: WARNINGS[apiError.code].flag, message: apiError.message, details: apiError.details || [], ack });
        return null;
      }
      setFieldErrors(serverFieldErrors(apiError));
      setBanner({ type: 'error', message: apiError.status === 409 ? `${apiError.message} Your edits are still here — copy anything you need, then reload.` : apiError.message });
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function verify(ack = {}) {
    setDialog(null);
    let current = detail;
    if (dirty) {
      current = await save({ quietSuccess: true });
      if (!current) return;
    }
    setBusy('verify');
    setBanner(null);
    try {
      const verified = await verifyInvoice(id, { version: current.version, ...ack });
      setDetail(verified);
      setBanner({ type: 'success', message: 'Invoice verified. It now counts in your dashboard, GST totals and payments.' });
    } catch (err) {
      const apiError = toApiError(err);
      if (WARNINGS[apiError.code]) {
        // The backend may have refreshed its duplicate and GST checks; reload to get the latest version number.
        const fresh = await getInvoice(id).catch(() => null);
        if (fresh) setDetail(fresh);
        setDialog({ action: 'verify', kind: WARNINGS[apiError.code].kind, flag: WARNINGS[apiError.code].flag, message: apiError.message, details: apiError.details || [], ack });
      } else {
        setFieldErrors(serverFieldErrors(apiError));
        setBanner({ type: 'error', message: apiError.message });
      }
    } finally {
      setBusy(null);
    }
  }

  async function reject() {
    setBusy('reject');
    try {
      const updated = await rejectInvoice(id, rejectReason.trim() || undefined);
      setDialog(null);
      setRejectReason('');
      setDetail(updated);
      setBanner({ type: 'info', message: 'Invoice rejected. It is kept for your records but never counted in totals.' });
    } catch (err) {
      setBanner({ type: 'error', message: toApiError(err).message });
      setDialog(null);
    } finally {
      setBusy(null);
    }
  }

  async function reprocess() {
    setDialog(null);
    setBusy('reprocess');
    try {
      await reprocessInvoice(id);
      loadedVersion.current = null;
      setBanner({ type: 'info', message: 'The AI is reading the document again.' });
      await reload({ quiet: true });
    } catch (err) {
      setBanner({ type: 'error', message: toApiError(err).message });
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy('delete');
    try {
      await deleteInvoice(id);
      skipBlockRef.current = true;
      navigate('/invoices', { replace: true });
    } catch (err) {
      setDialog(null);
      setBanner({ type: 'error', message: toApiError(err).message });
      setBusy(null);
    }
  }

  // ---- render
  if (loading && !detail) return <Loading label="Loading invoice…" />;
  if (error && !detail) {
    return (
      <div className="space-y-4">
        <BackLink />
        {error.status === 404
          ? <LoadError error={{ message: 'It may have been deleted, or the link is wrong.' }} title="Invoice not found" />
          : <LoadError error={error} onRetry={reload} title="Could not load this invoice" />}
      </div>
    );
  }

  const title = detail.data?.invoiceNumber || detail.invoiceNumber || detail.document?.originalName || 'Invoice';
  const totals = form ? quickTotals(form) : null;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BackLink />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-600">
              <StatusBadge status={detail.status} />
              <PaymentBadge status={detail.paymentStatus} />
              {detail.extraction?.method && <span>Read by {detail.extraction.method === 'llm_vision' ? 'AI (vision)' : detail.extraction.method === 'manual' ? 'manual entry' : 'rule-based parsing'}</span>}
              {detail.extraction?.confidence != null && <span>· confidence {formatPercent(detail.extraction.confidence)}</span>}
              <span>· uploaded {formatDateTime(detail.createdAt)}</span>
            </div>
          </div>
          {canDelete && !isBusy(detail.status) && (
            <Button variant="ghost" onClick={() => setDialog({ kind: 'delete' })} disabled={Boolean(busy)}>
              <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete
            </Button>
          )}
        </div>
      </div>

      {banner && <Alert type={banner.type}>{banner.message}</Alert>}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <DocumentViewer invoiceId={detail.id} document={detail.document} />

        <div className="min-w-0 space-y-6">
          {isBusy(detail.status) && (
            <Card>
              <p role="status" className="flex items-center gap-3 text-sm text-slate-700">
                <Spinner className="h-5 w-5 text-brand-600" /> The AI is reading this document. This usually takes under a minute; this page updates by itself.
              </p>
            </Card>
          )}

          {detail.status === 'failed' && (
            <Alert type="error">
              <p className="font-medium">The AI could not read this document.</p>
              <p className="mt-1">{detail.extraction?.error || 'Unknown error.'} You can try again, or type the details below and save.</p>
              <Button variant="secondary" size="sm" className="mt-3" onClick={reprocess} disabled={Boolean(busy)}>
                {busy === 'reprocess' ? <Spinner /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />} Try reading again
              </Button>
            </Alert>
          )}

          {detail.status === 'rejected' && (
            <Alert type="info">Rejected{detail.rejectedReason ? `: ${detail.rejectedReason}` : ''}. Rejected invoices cannot be edited and never count in totals.</Alert>
          )}
          {detail.status === 'verified' && (
            <Alert type="success">
              Verified {formatDateTime(detail.verifiedAt)}. Edits are still possible; the totals and the vendor are updated when you save.
              {detail.balance > 0 && <> <Link to={`/payments?record=${detail.id}`} className="font-medium underline">Record a payment</Link> (balance {formatINR(detail.balance)}).</>}
            </Alert>
          )}

          {!isBusy(detail.status) && <ReviewWarnings detail={detail} />}

          {form && !isBusy(detail.status) && (
            <form noValidate onSubmit={(e) => { e.preventDefault(); save(); }} className="space-y-6" aria-label="Invoice details">
              <Card title="Vendor (supplier)">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <TextField {...fieldProps('vendor.name', 'Vendor name')} className="sm:col-span-2" />
                  <TextField {...fieldProps('vendor.gstin', 'Vendor GSTIN', { autoCapitalize: 'characters', maxLength: 20 })} />
                  <TextField {...fieldProps('vendor.address', 'Vendor address')} />
                </div>
              </Card>

              <Card title="Invoice">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <TextField {...fieldProps('invoiceNumber', 'Invoice number')} />
                  <TextField {...fieldProps('placeOfSupply', 'Place of supply')} />
                  <TextField {...fieldProps('invoiceDate', 'Invoice date', { placeholder: 'DD/MM/YYYY', inputMode: 'numeric', maxLength: 10 })} />
                  <TextField {...fieldProps('dueDate', 'Due date', { placeholder: 'DD/MM/YYYY', inputMode: 'numeric', maxLength: 10 })} />
                  <TextField {...fieldProps('paymentTerms', 'Payment terms')} />
                  <TextField {...fieldProps('customer.gstin', 'Buyer GSTIN (yours)', { autoCapitalize: 'characters', maxLength: 20 })} />
                </div>
              </Card>

              <Card
                title={`Line items (${form.items.length})`}
                actions={editable && (
                  <Button variant="secondary" size="sm" onClick={() => setForm((f) => ({ ...f, items: [...f.items, newItem()] }))} disabled={Boolean(busy) || form.items.length >= 200}>
                    <Plus className="h-4 w-4" aria-hidden="true" /> Add item
                  </Button>
                )}
              >
                {form.items.length === 0 && <p className="text-sm text-slate-600">No line items. Add them if you want item-level checks, or leave empty.</p>}
                {warningFor('items') && <p className="mb-3 text-xs font-medium text-amber-700">{warningFor('items')}</p>}
                <ol className="space-y-4">
                  {form.items.map((_, i) => (
                    <li key={i} className="rounded-lg border border-slate-200 p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <h3 className="text-sm font-medium text-slate-800">Item {i + 1}</h3>
                        {editable && (
                          <Button variant="ghost" size="sm" aria-label={`Remove item ${i + 1}`} onClick={() => setForm((f) => ({ ...f, items: f.items.filter((__, n) => n !== i) }))} disabled={Boolean(busy)}>
                            <Trash2 className="h-4 w-4" aria-hidden="true" /> Remove
                          </Button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        {ITEM_FIELDS.map(([k, label, kind]) => (
                          <TextField
                            key={k}
                            {...fieldProps(`items.${i}.${k}`, label, { inputMode: kind === 'text' ? undefined : 'decimal' })}
                            aria-label={`Item ${i + 1} ${label}`}
                            className={k === 'description' ? 'col-span-2 sm:col-span-4' : ''}
                          />
                        ))}
                      </div>
                    </li>
                  ))}
                </ol>
              </Card>

              <Card title="Taxes and totals (₹)">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {AMOUNT_FIELDS.map(([k, label]) => (
                    <TextField key={k} {...fieldProps(k, label, { inputMode: 'decimal', className: k === 'grandTotal' ? 'sm:col-span-2' : '' })} />
                  ))}
                </div>
                {totals && (
                  <p role="status" className={`mt-4 rounded-lg px-3 py-2 text-sm ${totals.difference === 0 ? 'bg-emerald-50 text-emerald-800' : Math.abs(totals.difference) <= 100 ? 'bg-sky-50 text-sky-800' : 'bg-red-50 text-red-800'}`}>
                    Taxable value + taxes + charges + round off = <strong className="tabular-nums">{formatINR(totals.computed)}</strong>.{' '}
                    {totals.difference === 0 ? 'Matches the grand total.' : `Grand total differs by ${formatINR(Math.abs(totals.difference))}${Math.abs(totals.difference) <= 100 ? ' (rounding).' : '.'}`}
                  </p>
                )}
              </Card>

              {(busy === 'verify' || (busy === 'save' && detail.status === 'verified')) && (
                <p role="status" className="text-sm text-slate-600">Checking GST. If the AI service was asleep, this can take up to 90 seconds.</p>
              )}
              {editable && (
                <div className="sticky bottom-0 z-10 -mx-4 flex flex-col gap-2 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:mx-0 sm:flex-row sm:items-center sm:justify-end sm:rounded-xl sm:border">
                  {dirty && <p className="text-sm font-medium text-amber-700 sm:mr-auto" role="status">You have unsaved changes</p>}
                  {detail.status === 'review_required' && (
                    <Button variant="ghost" className="justify-center text-red-700" onClick={() => setDialog({ kind: 'reject' })} disabled={Boolean(busy)}>Reject</Button>
                  )}
                  <Button type="submit" variant="secondary" className="justify-center" disabled={!dirty || Boolean(busy)}>
                    {busy === 'save' ? <><Spinner /> Saving…</> : 'Save'}
                  </Button>
                  {detail.status === 'review_required' && (
                    <Button className="justify-center" onClick={() => verify()} disabled={Boolean(busy)}>
                      {busy === 'verify' ? <><Spinner /> Verifying…</> : dirty ? 'Save and verify' : 'Verify'}
                    </Button>
                  )}
                </div>
              )}
            </form>
          )}

          {detail.payments?.length > 0 && (
            <Card title="Payments">
              <ul className="divide-y divide-slate-100 text-sm">
                {detail.payments.map((p) => (
                  <li key={p.id} className="flex justify-between py-2">
                    <span>{formatDate(p.paidOn)} · {p.method.replace('_', ' ')}{p.reference ? ` · ${p.reference}` : ''}</span>
                    <span className="font-medium tabular-nums">{formatINR(p.amount)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      {/* ---- dialogs */}
      <Modal
        open={Boolean(dialog?.flag)}
        title={dialog?.kind === 'duplicate' ? 'Verify a possible duplicate?'
          : `${dialog?.action === 'save' ? 'Save' : 'Verify'} ${dialog?.kind === 'unavailable' ? 'without a GST check' : 'with GST errors'}?`}
        onClose={() => setDialog(null)}
        footer={(
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>Go back and check</Button>
            <Button
              variant="danger"
              onClick={() => {
                const ack = { ...dialog.ack, [dialog.flag]: true };
                if (dialog.action === 'save') save({ ack });
                else verify(ack);
              }}
            >
              {dialog?.action === 'save' ? 'Save anyway' : 'Verify anyway'}
            </Button>
          </>
        )}
      >
        <p>{dialog?.message}</p>
        {dialog?.kind === 'duplicate' && (
          <ul className="list-disc space-y-1 pl-5">
            {dialog.details.map((c) => <li key={c.invoiceId}>{c.invoiceNumber || 'Invoice'}{c.vendorName ? ` from ${c.vendorName}` : ''}</li>)}
          </ul>
        )}
        {dialog?.kind === 'validation' && (
          <ul className="list-disc space-y-1 pl-5">{dialog.details.map((i, n) => <li key={n}>{i.message}</li>)}</ul>
        )}
        <p className="text-slate-600">Verified invoices count in totals, GST figures and payments.{dialog?.action === 'save' ? ' Your confirmation is recorded in the activity log.' : ''}</p>
      </Modal>

      <Modal
        open={dialog?.kind === 'reject'}
        title="Reject this invoice?"
        onClose={() => setDialog(null)}
        footer={(
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>Cancel</Button>
            <Button variant="danger" onClick={reject} disabled={busy === 'reject'}>{busy === 'reject' ? <><Spinner /> Rejecting…</> : 'Reject invoice'}</Button>
          </>
        )}
      >
        <p>It is kept for your records but never counted. Rejected invoices cannot be edited.</p>
        <label htmlFor="reject-reason" className="block font-medium text-slate-700">Reason (optional)</label>
        <textarea
          id="reject-reason"
          rows={3}
          maxLength={500}
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
          className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
          placeholder="e.g. Not our purchase, sent by mistake"
        />
      </Modal>

      <Modal
        open={dialog?.kind === 'delete'}
        title="Delete this invoice?"
        onClose={() => setDialog(null)}
        footer={(
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>Cancel</Button>
            <Button variant="danger" onClick={remove} disabled={busy === 'delete'}>{busy === 'delete' ? <><Spinner /> Deleting…</> : 'Delete permanently'}</Button>
          </>
        )}
      >
        <p>This permanently deletes the invoice, its stored document and any payments recorded against it. This cannot be undone.</p>
      </Modal>

      <Modal
        open={blocker.state === 'blocked'}
        title="Leave without saving?"
        onClose={() => blocker.reset?.()}
        footer={(
          <>
            <Button variant="secondary" onClick={() => blocker.reset?.()}>Stay on this page</Button>
            <Button variant="danger" onClick={() => blocker.proceed?.()}>Leave and discard changes</Button>
          </>
        )}
      >
        <p>You changed this invoice but did not save. If you leave now, your changes are lost.</p>
      </Modal>
    </div>
  );
}

function BackLink() {
  return (
    <Link to="/invoices" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All invoices
    </Link>
  );
}
