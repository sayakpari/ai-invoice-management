import Badge from '../ui/Badge';
import Spinner from '../ui/Spinner';

/** Document workflow status (backend models/Invoice.js STATUSES) → label + colour. */
export const STATUS_INFO = {
  uploaded: { label: 'Queued', tone: 'info' },
  processing: { label: 'Reading…', tone: 'info' },
  review_required: { label: 'Needs review', tone: 'warning' },
  verified: { label: 'Verified', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  rejected: { label: 'Rejected', tone: 'neutral' },
};

export const PAYMENT_INFO = {
  unpaid: { label: 'Unpaid', tone: 'neutral' },
  partially_paid: { label: 'Part paid', tone: 'info' },
  paid: { label: 'Paid', tone: 'success' },
  overdue: { label: 'Overdue', tone: 'danger' },
};

export const isBusy = (status) => status === 'uploaded' || status === 'processing';

export function StatusBadge({ status }) {
  const info = STATUS_INFO[status] || { label: status, tone: 'neutral' };
  return (
    <Badge tone={info.tone}>
      {isBusy(status) && <Spinner className="h-3 w-3" />}
      {info.label}
    </Badge>
  );
}

export function PaymentBadge({ status }) {
  if (!status) return null;
  const info = PAYMENT_INFO[status] || { label: status, tone: 'neutral' };
  return <Badge tone={info.tone}>{info.label}</Badge>;
}
