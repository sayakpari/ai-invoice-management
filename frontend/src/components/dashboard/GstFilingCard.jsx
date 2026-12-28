import { Link } from 'react-router';
import { CalendarClock, ExternalLink } from 'lucide-react';
import Badge from '../ui/Badge';
import { Card } from '../ui/LoadState';
import { formatDate, formatMonth } from '../../utils/format';

/** Upcoming GST filing REMINDERS (GET /api/analytics/gst-filing or overview.gstFiling). Never official dates. */
export default function GstFilingCard({ filing }) {
  const items = filing?.items || [];
  return (
    <Card title="GST filing reminders" actions={<Link to="/settings#gst-filing" className="text-sm font-medium text-brand-700 hover:underline">Change dates</Link>}>
      {!filing?.settings?.enabled ? (
        <p className="text-sm text-slate-600">Filing reminders are turned off. <Link to="/settings#gst-filing" className="font-medium text-brand-700 underline">Turn them on</Link></p>
      ) : items.length === 0 ? (
        <p className="text-sm text-slate-600">No returns are set up. Add them in Settings.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((i) => (
            <li key={`${i.code}-${i.period}`} className="flex items-start gap-3 py-3 first:pt-0">
              <CalendarClock className={`mt-0.5 h-5 w-5 shrink-0 ${i.remind ? 'text-amber-600' : 'text-slate-400'}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-900">{i.code} <span className="font-normal text-slate-600">for {formatMonth(i.period)}</span></p>
                <p className="text-sm text-slate-600">
                  Due <span className="font-medium tabular-nums text-slate-900">{formatDate(i.dueDate)}</span>
                  {' · '}{i.daysLeft === 0 ? 'today' : i.daysLeft === 1 ? 'tomorrow' : `in ${i.daysLeft} days`}
                </p>
                <Badge tone={i.remind ? 'warning' : 'neutral'} className="mt-1.5">Confirm on the GST portal</Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-slate-500">
        {filing?.disclaimer}{' '}
        <a href="https://www.gst.gov.in/" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-brand-700 hover:underline">
          gst.gov.in <ExternalLink className="h-3 w-3" aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span>
        </a>
        {filing && !filing.businessHasGstin && <> Add your GSTIN in Settings to get reminder notifications.</>}
      </p>
    </Card>
  );
}
