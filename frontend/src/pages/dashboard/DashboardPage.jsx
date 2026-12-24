import { useState } from 'react';
import { Link } from 'react-router';
import { BarChart3, ClipboardCheck } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import SelectField from '../../components/ui/SelectField';
import EmptyState from '../../components/ui/EmptyState';
import { buttonClasses } from '../../components/ui/Button';
import { Loading, LoadError, Card } from '../../components/ui/LoadState';
import StatTile from '../../components/dashboard/StatTile';
import GstMonthlyChart, { GstMonthlyTable } from '../../components/dashboard/GstMonthlyChart';
import GstFilingCard from '../../components/dashboard/GstFilingCard';
import ExportButton from '../../components/invoices/ExportButton';
import { PaymentBadge } from '../../components/invoices/StatusBadges';
import { getOverview, getMonthly } from '../../api/analytics';
import { exportGstSummary } from '../../api/exports';
import { useApiData } from '../../hooks/useApiData';
import { formatINR, formatDate } from '../../utils/format';

/**
 * GET /api/analytics/overview (tiles, GST totals, vendors, due/overdue lists, filing reminders)
 * GET /api/analytics/monthly?months=N (monthly CGST/SGST/IGST/cess)
 * Every figure counts VERIFIED invoices only.
 */
export default function DashboardPage() {
  const [months, setMonths] = useState(6);
  const overview = useApiData((signal) => getOverview({ signal }), []);
  const monthly = useApiData((signal) => getMonthly(months, { signal }), [months]);

  const exportAction = <ExportButton label="GST summary (Excel)" run={() => exportGstSummary(12)} />;
  if (!overview.data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Dashboard" description="Spending and GST from your verified invoices." actions={exportAction} />
        {overview.error
          ? <LoadError error={overview.error} onRetry={overview.reload} title="Could not load the dashboard" />
          : <Loading label="Loading dashboard…" />}
      </div>
    );
  }

  const o = overview.data;
  const c = o.cards;
  const hasVerified = c.totalInvoices > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description={`Spending and GST from your verified invoices, as of ${formatDate(o.asOf)}.`}
        actions={exportAction}
      />

      {c.pendingReview > 0 && (
        <Link to="/invoices?status=review_required" className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100">
          <ClipboardCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span><strong>{c.pendingReview}</strong> invoice{c.pendingReview > 1 ? 's' : ''} waiting for your review. They are not counted until verified.</span>
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Total spend" value={formatINR(c.totalInvoiced, { whole: true })} sub={`${c.totalInvoices} verified invoice${c.totalInvoices === 1 ? '' : 's'}`} tone="brand" />
        <StatTile label="GST this month" value={formatINR(o.gstThisMonth.totalTax, { whole: true })} sub={`CGST ${formatINR(o.gstThisMonth.cgst, { whole: true })} · SGST ${formatINR(o.gstThisMonth.sgst, { whole: true })} · IGST ${formatINR(o.gstThisMonth.igst, { whole: true })}`} />
        <StatTile label="Outstanding" value={formatINR(c.totalOutstanding, { whole: true })} sub={`${formatINR(c.dueThisWeek, { whole: true })} due in the next 7 days`} tone="warning" to="/invoices?paymentStatus=unpaid" />
        <StatTile label="Overdue" value={formatINR(c.totalOverdue, { whole: true })} sub={`${c.overdueCount} invoice${c.overdueCount === 1 ? '' : 's'}`} tone={c.overdueCount ? 'danger' : 'success'} to="/invoices?paymentStatus=overdue" />
      </div>

      {!hasVerified && (
        <EmptyState icon={BarChart3} title="No verified invoices yet" description="Upload an invoice and verify it. Its spending and GST then appear here.">
          <Link to="/invoices" className={buttonClasses()}>Go to Invoices</Link>
        </EmptyState>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          title="GST by month"
          actions={(
            <SelectField id="gst-months" label="Period" className="w-40 [&_label]:sr-only" value={String(months)} onChange={(e) => setMonths(Number(e.target.value))} options={[{ value: '6', label: 'Last 6 months' }, { value: '12', label: 'Last 12 months' }]} />
          )}
        >
          {monthly.loading && !monthly.data && <Loading label="Loading monthly GST…" />}
          {monthly.error && !monthly.data && <LoadError error={monthly.error} onRetry={monthly.reload} title="Could not load monthly GST" />}
          {monthly.data && (
            <div className="space-y-6">
              <GstMonthlyChart months={monthly.data.items} />
              <GstMonthlyTable months={monthly.data.items} />
              <p className="text-xs text-slate-500">By invoice date. Input tax on your purchase invoices as read from the documents and checked by you — not a GST return.</p>
            </div>
          )}
        </Card>

        <div className="space-y-6">
          <GstFilingCard filing={o.gstFiling} />
          <Card title="Top vendors">
            {o.topVendors.length === 0 ? <p className="text-sm text-slate-600">No verified invoices yet.</p> : (
              <ol className="space-y-3">
                {o.topVendors.map((v) => (
                  <li key={v.vendorId || v.vendorName} className="flex items-start justify-between gap-3 text-sm">
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-slate-900">{v.vendorName}</span>
                      <span className="text-xs text-slate-500">{v.invoiceCount} invoice{v.invoiceCount === 1 ? '' : 's'} · outstanding {formatINR(v.outstanding, { whole: true })}</span>
                    </span>
                    <span className="shrink-0 font-medium tabular-nums">{formatINR(v.invoiced, { whole: true })}</span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <DueList title="Overdue payments" items={o.overdueInvoices} empty="Nothing overdue." />
        <DueList title="Due in the next 7 days" items={o.upcomingPayments} empty="Nothing due this week." />
      </div>
    </div>
  );
}

function DueList({ title, items, empty }) {
  return (
    <Card title={title}>
      {items.length === 0 ? <p className="text-sm text-slate-600">{empty}</p> : (
        <ul className="divide-y divide-slate-100">
          {items.map((inv) => (
            <li key={inv.id}>
              <Link to={`/invoices/${inv.id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm hover:bg-slate-50">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-slate-900">{inv.vendorName || 'Unknown vendor'} · {inv.invoiceNumber}</span>
                  <span className="text-xs text-slate-500">Due {formatDate(inv.dueDate)}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <PaymentBadge status={inv.paymentStatus} />
                  <span className="font-medium tabular-nums">{formatINR(inv.balance)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
