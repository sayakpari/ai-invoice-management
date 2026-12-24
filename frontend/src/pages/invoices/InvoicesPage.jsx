import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { FileText, SearchX, Search } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import TextField from '../../components/ui/TextField';
import SelectField from '../../components/ui/SelectField';
import DateField from '../../components/ui/DateField';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import Pagination from '../../components/ui/Pagination';
import { Loading, LoadError } from '../../components/ui/LoadState';
import UploadPanel from '../../components/invoices/UploadPanel';
import ExportButton from '../../components/invoices/ExportButton';
import { exportInvoices } from '../../api/exports';
import { StatusBadge, PaymentBadge, STATUS_INFO, PAYMENT_INFO, isBusy } from '../../components/invoices/StatusBadges';
import { listInvoices } from '../../api/invoices';
import { useApiData } from '../../hooks/useApiData';
import { formatINR, formatDate } from '../../utils/format';

const PAGE_SIZE = 20;
const POLL_MS = 4000;
const FILTER_KEYS = ['search', 'status', 'paymentStatus', 'dateFrom', 'dateTo', 'sort'];

const STATUS_OPTIONS = [{ value: '', label: 'All statuses' }, ...Object.entries(STATUS_INFO).map(([value, i]) => ({ value, label: i.label.replace('…', '') }))];
const PAYMENT_OPTIONS = [{ value: '', label: 'Any payment status' }, ...Object.entries(PAYMENT_INFO).map(([value, i]) => ({ value, label: i.label }))];
const SORT_OPTIONS = [
  { value: '-createdAt', label: 'Newest uploads first' },
  { value: 'createdAt', label: 'Oldest uploads first' },
  { value: '-invoiceDate', label: 'Invoice date (newest)' },
  { value: 'invoiceDate', label: 'Invoice date (oldest)' },
  { value: 'dueDate', label: 'Due date (soonest)' },
  { value: '-grandTotal', label: 'Amount (highest)' },
  { value: 'grandTotal', label: 'Amount (lowest)' },
  { value: 'vendorName', label: 'Vendor (A–Z)' },
];

/**
 * GET /api/invoices with search, filters, sorting and pagination. Filters live in the URL
 * (?status=failed&page=2) so Back/Forward and shared links work. While any listed invoice is still
 * being read by the AI, the list refreshes quietly every few seconds.
 */
export default function InvoicesPage() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) || ''])), [params]);
  const page = Math.max(1, Number(params.get('page')) || 1);
  const query = useMemo(() => ({ ...filters, sort: filters.sort || '-createdAt', page, limit: PAGE_SIZE }), [filters, page]);
  const queryKey = JSON.stringify(query);

  const { data, error, loading, reload } = useApiData((signal) => listInvoices(query, { signal }), [queryKey]);

  // Search box: typed text is applied after a short pause (no request per keystroke).
  const [searchText, setSearchText] = useState(filters.search);
  useEffect(() => setSearchText(filters.search), [filters.search]);
  useEffect(() => {
    if (searchText.trim() === filters.search) return undefined;
    const t = setTimeout(() => setFilter('search', searchText.trim()), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchText]);

  const anyBusy = data?.items?.some((i) => isBusy(i.status));
  useEffect(() => {
    if (!anyBusy) return undefined;
    const t = setInterval(() => reload({ quiet: true }), POLL_MS);
    return () => clearInterval(t);
  }, [anyBusy, reload]);

  function setFilter(key, value) {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value); else next.delete(key);
      if (key !== 'page') next.delete('page');
      return next;
    }, { replace: key === 'search' });
  }

  const hasFilters = FILTER_KEYS.some((k) => k !== 'sort' && filters[k]);
  const items = data?.items || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Invoices"
        description="Upload invoices, then review what the AI read before they count in your totals."
        actions={<ExportButton label="Export list to Excel" run={() => exportInvoices({ ...filters, sort: filters.sort || undefined })} />}
      />

      <UploadPanel onUploaded={() => reload({ quiet: true })} />

      <section aria-labelledby="list-heading" className="space-y-4">
        <h2 id="list-heading" className="sr-only">Invoice list</h2>
        <form role="search" aria-label="Filter invoices" onSubmit={(e) => e.preventDefault()} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-6">
          <TextField
            id="inv-search"
            className="sm:col-span-2"
            label="Search"
            type="search"
            placeholder="Invoice no., vendor or GSTIN"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            trailing={<Search className="mr-2 h-4 w-4 text-slate-400" aria-hidden="true" />}
          />
          <SelectField id="inv-status" label="Status" options={STATUS_OPTIONS} value={filters.status} onChange={(e) => setFilter('status', e.target.value)} />
          <SelectField id="inv-payment" label="Payment" options={PAYMENT_OPTIONS} value={filters.paymentStatus} onChange={(e) => setFilter('paymentStatus', e.target.value)} />
          <DateField id="inv-from" label="Invoice date from" value={filters.dateFrom || null} onChange={(v) => setFilter('dateFrom', v)} />
          <DateField id="inv-to" label="Invoice date to" value={filters.dateTo || null} onChange={(v) => setFilter('dateTo', v)} />
          <SelectField id="inv-sort" className="sm:col-span-2 lg:col-span-2" label="Sort by" options={SORT_OPTIONS} value={filters.sort || '-createdAt'} onChange={(e) => setFilter('sort', e.target.value === '-createdAt' ? '' : e.target.value)} />
          {hasFilters && (
            <div className="flex items-end sm:col-span-2 lg:col-span-4 lg:justify-end">
              <Button variant="ghost" onClick={() => { setSearchText(''); setParams(filters.sort ? { sort: filters.sort } : {}); }}>Clear filters</Button>
            </div>
          )}
        </form>

        {loading && !data && <Loading label="Loading invoices…" />}
        {error && !data && <LoadError error={error} onRetry={reload} title="Could not load invoices" />}
        {data && items.length === 0 && (hasFilters ? (
          <EmptyState icon={SearchX} title="No invoices match these filters" description="Try a different search or clear the filters.">
            <Button variant="secondary" onClick={() => { setSearchText(''); setParams({}); }}>Clear filters</Button>
          </EmptyState>
        ) : (
          <EmptyState icon={FileText} title="No invoices yet" description="Upload your first invoice above. The AI reads it, then you check the details and verify it." />
        ))}

        {data && items.length > 0 && (
          <>
            {error && <p role="alert" className="text-sm text-red-700">Could not refresh: {error.message}</p>}
            <div aria-busy={loading} className={loading ? 'opacity-60 transition-opacity' : ''}>
              <InvoiceTable items={items} />
              <InvoiceCards items={items} />
            </div>
            <Pagination page={data.pagination.page} pages={data.pagination.pages} total={data.pagination.total} limit={data.pagination.limit} onChange={(p) => setFilter('page', p > 1 ? String(p) : '')} label="Invoice pages" />
          </>
        )}
      </section>
    </div>
  );
}

const label = (inv) => inv.invoiceNumber || inv.document?.originalName || 'Untitled invoice';

function InvoiceTable({ items }) {
  return (
    <div className="hidden overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm md:block">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th scope="col" className="px-4 py-3">Invoice</th>
            <th scope="col" className="px-4 py-3">Vendor</th>
            <th scope="col" className="px-4 py-3">Invoice date</th>
            <th scope="col" className="px-4 py-3">Due date</th>
            <th scope="col" className="px-4 py-3 text-right">Total</th>
            <th scope="col" className="px-4 py-3">Status</th>
            <th scope="col" className="px-4 py-3">Payment</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((inv) => (
            <tr key={inv.id} className="hover:bg-slate-50">
              <td className="max-w-[14rem] px-4 py-3">
                <Link to={`/invoices/${inv.id}`} className="block truncate font-medium text-brand-700 hover:underline">{label(inv)}</Link>
              </td>
              <td className="max-w-[14rem] px-4 py-3">
                <span className="block truncate text-slate-900">{inv.vendorName || '—'}</span>
                {inv.vendorGstin && <span className="block font-mono text-xs text-slate-500">{inv.vendorGstin}</span>}
              </td>
              <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatDate(inv.invoiceDate)}</td>
              <td className="whitespace-nowrap px-4 py-3 tabular-nums">{formatDate(inv.dueDate)}</td>
              <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{formatINR(inv.grandTotal)}</td>
              <td className="px-4 py-3"><StatusBadge status={inv.status} /></td>
              <td className="px-4 py-3"><PaymentBadge status={inv.paymentStatus} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function InvoiceCards({ items }) {
  return (
    <ul className="space-y-3 md:hidden" aria-label="Invoices">
      {items.map((inv) => (
        <li key={inv.id}>
          <Link to={`/invoices/${inv.id}`} className="block rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-brand-200">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-medium text-slate-900">{label(inv)}</p>
                <p className="truncate text-sm text-slate-600">{inv.vendorName || 'Vendor not read yet'}</p>
              </div>
              <p className="shrink-0 font-semibold tabular-nums text-slate-900">{formatINR(inv.grandTotal)}</p>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <StatusBadge status={inv.status} />
              <PaymentBadge status={inv.paymentStatus} />
              <span className="tabular-nums">Dated {formatDate(inv.invoiceDate)}</span>
              {inv.dueDate && <span className="tabular-nums">· Due {formatDate(inv.dueDate)}</span>}
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
