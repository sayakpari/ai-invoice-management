import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Building2, SearchX } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import TextField from '../../components/ui/TextField';
import SelectField from '../../components/ui/SelectField';
import EmptyState from '../../components/ui/EmptyState';
import Pagination from '../../components/ui/Pagination';
import Badge from '../../components/ui/Badge';
import { Loading, LoadError } from '../../components/ui/LoadState';
import { listVendors } from '../../api/vendors';
import { useApiData } from '../../hooks/useApiData';
import { formatINR, formatDate } from '../../utils/format';

const LIMIT = 20;
const SORTS = [
  { value: '-totalInvoiced', label: 'Most invoiced' },
  { value: '-outstanding', label: 'Most outstanding' },
  { value: 'name', label: 'Name (A–Z)' },
  { value: '-invoiceCount', label: 'Most invoices' },
];

/** GET /api/vendors — suppliers created automatically when invoices are verified. */
export default function VendorsPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '';
  const sort = params.get('sort') || '-totalInvoiced';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const key = JSON.stringify({ q, sort, page });
  const { data, error, loading, reload } = useApiData((signal) => listVendors({ q: q || undefined, sort, page, limit: LIMIT }, { signal }), [key]);

  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);
  useEffect(() => {
    if (text.trim() === q) return undefined;
    const t = setTimeout(() => set('q', text.trim()), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  function set(k, v) {
    setParams((prev) => {
      const n = new URLSearchParams(prev);
      if (v) n.set(k, v); else n.delete(k);
      if (k !== 'page') n.delete('page');
      return n;
    }, { replace: k === 'q' });
  }

  const items = data?.items || [];
  const pages = useMemo(() => Math.ceil((data?.pagination?.total || 0) / LIMIT), [data]);

  return (
    <div className="space-y-6">
      <PageHeader title="Vendors" description="Suppliers are added automatically when you verify their invoices. Totals count verified invoices only." />
      <form role="search" aria-label="Filter vendors" onSubmit={(e) => e.preventDefault()} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-3">
        <TextField id="v-search" className="sm:col-span-2" label="Search" type="search" placeholder="Vendor name or GSTIN" value={text} onChange={(e) => setText(e.target.value)} />
        <SelectField id="v-sort" label="Sort by" options={SORTS} value={sort} onChange={(e) => set('sort', e.target.value === '-totalInvoiced' ? '' : e.target.value)} />
      </form>

      {loading && !data && <Loading label="Loading vendors…" />}
      {error && !data && <LoadError error={error} onRetry={reload} title="Could not load vendors" />}
      {data && items.length === 0 && (q
        ? <EmptyState icon={SearchX} title="No vendors match your search" />
        : <EmptyState icon={Building2} title="No vendors yet" description="Verify an invoice and its supplier appears here." />)}

      {items.length > 0 && (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm md:block">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3">Vendor</th>
                  <th scope="col" className="px-4 py-3 text-right">Invoices</th>
                  <th scope="col" className="px-4 py-3 text-right">Invoiced</th>
                  <th scope="col" className="px-4 py-3 text-right">Paid</th>
                  <th scope="col" className="px-4 py-3 text-right">Outstanding</th>
                  <th scope="col" className="px-4 py-3">Last invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {items.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link to={`/vendors/${v.id}`} className="font-medium text-brand-700 hover:underline">{v.name}</Link>
                      {v.gstin && <span className="block font-mono text-xs text-slate-500">{v.gstin}</span>}
                    </td>
                    <td className="px-4 py-3 text-right">{v.invoiceCount}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">{formatINR(v.totalInvoiced)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">{formatINR(v.totalPaid)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-medium">
                      {formatINR(v.outstanding)}
                      {v.overdueCount > 0 && <Badge tone="danger" className="ml-2">{v.overdueCount} overdue</Badge>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{formatDate(v.lastInvoiceDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-3 md:hidden" aria-label="Vendors">
            {items.map((v) => (
              <li key={v.id}>
                <Link to={`/vendors/${v.id}`} className="block rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 truncate font-medium text-slate-900">{v.name}</p>
                    <p className="shrink-0 text-right font-semibold tabular-nums">{formatINR(v.outstanding)}<span className="block text-xs font-normal text-slate-500">outstanding</span></p>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{v.invoiceCount} invoices · invoiced {formatINR(v.totalInvoiced)}</p>
                  {v.overdueCount > 0 && <Badge tone="danger" className="mt-2">{v.overdueCount} overdue</Badge>}
                </Link>
              </li>
            ))}
          </ul>
          <Pagination page={page} pages={pages} total={data.pagination.total} limit={LIMIT} onChange={(p) => set('page', p > 1 ? String(p) : '')} label="Vendor pages" />
        </>
      )}
    </div>
  );
}
