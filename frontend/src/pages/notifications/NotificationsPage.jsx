import { useState } from 'react';
import { Link } from 'react-router';
import { Bell, CalendarClock, Copy, AlertTriangle, IndianRupee, Info } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import Button from '../../components/ui/Button';
import SelectField from '../../components/ui/SelectField';
import EmptyState from '../../components/ui/EmptyState';
import Pagination from '../../components/ui/Pagination';
import Alert from '../../components/ui/Alert';
import { Loading, LoadError } from '../../components/ui/LoadState';
import { listNotifications, markRead, markAllRead } from '../../api/notifications';
import { toApiError } from '../../api/client';
import { useApiData } from '../../hooks/useApiData';
import { formatDateTime } from '../../utils/format';

const LIMIT = 20;
const ICON = {
  gst_filing_due: CalendarClock, duplicate_detected: Copy, processing_failed: AlertTriangle,
  payment_due_soon: IndianRupee, payment_due_tomorrow: IndianRupee, payment_due_today: IndianRupee, payment_overdue: IndianRupee,
};

/** GET /api/notifications · PUT /api/notifications/:id/read · PUT /api/notifications/read-all */
export default function NotificationsPage() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const { data, error, loading, reload, setData } = useApiData((signal) => listNotifications({ page, limit: LIMIT, ...(unreadOnly ? { unreadOnly: 'true' } : {}) }, { signal }), [page, unreadOnly]);
  const [actionError, setActionError] = useState(null);

  async function read(n) {
    if (n.read) return;
    try {
      await markRead(n.id);
      setData((d) => ({ ...d, unread: Math.max(0, d.unread - 1), items: d.items.map((x) => (x.id === n.id ? { ...x, read: true } : x)) }));
    } catch (err) {
      setActionError(toApiError(err).message);
    }
  }
  async function readAll() {
    try {
      await markAllRead();
      reload({ quiet: true });
    } catch (err) {
      setActionError(toApiError(err).message);
    }
  }

  const items = data?.items || [];
  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description="Payment and GST filing reminders, processing failures and duplicate warnings."
        actions={data?.unread > 0 && <Button variant="secondary" onClick={readAll}>Mark all as read ({data.unread})</Button>}
      />
      {actionError && <Alert type="error">{actionError}</Alert>}
      <SelectField id="n-filter" label="Show" className="max-w-xs" options={[{ value: 'all', label: 'All notifications' }, { value: 'unread', label: 'Unread only' }]} value={unreadOnly ? 'unread' : 'all'} onChange={(e) => { setUnreadOnly(e.target.value === 'unread'); setPage(1); }} />
      {loading && !data && <Loading label="Loading notifications…" />}
      {error && !data && <LoadError error={error} onRetry={reload} title="Could not load notifications" />}
      {data && items.length === 0 && <EmptyState icon={Bell} title={unreadOnly ? 'No unread notifications' : 'No notifications yet'} />}
      {items.length > 0 && (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          {items.map((n) => {
            const Icon = ICON[n.type] || Info;
            return (
              <li key={n.id} className={`flex gap-3 px-4 py-3 sm:px-6 ${n.read ? '' : 'bg-brand-50/50'}`}>
                <Icon className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className={`text-sm ${n.read ? 'text-slate-800' : 'font-semibold text-slate-900'}`}>
                    {!n.read && <span className="sr-only">Unread: </span>}{n.title}
                  </p>
                  <p className="mt-0.5 text-sm text-slate-600">{n.message}</p>
                  <p className="mt-1 flex flex-wrap gap-3 text-xs text-slate-500">
                    <span>{formatDateTime(n.createdAt)}</span>
                    {n.invoiceId && <Link to={`/invoices/${n.invoiceId}`} onClick={() => read(n)} className="font-medium text-brand-700 hover:underline">Open invoice</Link>}
                    {n.type === 'gst_filing_due' && <a href="https://www.gst.gov.in/" target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 hover:underline">Confirm on the GST portal<span className="sr-only"> (opens in a new tab)</span></a>}
                  </p>
                </div>
                {!n.read && <Button variant="ghost" size="sm" onClick={() => read(n)} aria-label={`Mark "${n.title}" as read`}>Mark read</Button>}
              </li>
            );
          })}
        </ul>
      )}
      {data && <Pagination page={page} pages={Math.ceil(data.pagination.total / LIMIT)} total={data.pagination.total} limit={LIMIT} onChange={setPage} label="Notification pages" />}
    </div>
  );
}
