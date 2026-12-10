import { useBackendStatus } from '../../hooks/useBackendStatus';

const LABELS = {
  checking: { text: 'Checking server…', dot: 'bg-slate-400', title: 'Checking whether the backend is reachable' },
  online: { text: 'Server online', dot: 'bg-emerald-500', title: 'Backend and database are reachable' },
  degraded: { text: 'Database unavailable', dot: 'bg-amber-500', title: 'The backend is running but cannot reach the database' },
  offline: { text: 'Server offline', dot: 'bg-red-500', title: 'The backend did not respond' },
};

/**
 * Small indicator in the top bar, driven by the real GET /health endpoint.
 * Clicking it checks again immediately (it also re-checks every 60 seconds).
 */
export default function BackendStatus() {
  const { status, checkedAt, recheck } = useBackendStatus();
  const l = LABELS[status];
  const time = checkedAt ? ` · last checked ${checkedAt.toLocaleTimeString('en-IN')}` : '';
  return (
    <button
      type="button"
      onClick={recheck}
      title={`${l.title}${time}. Click to check again.`}
      className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
    >
      <span className={`h-2 w-2 rounded-full ${l.dot}`} aria-hidden="true" />
      <span role="status">{l.text}</span>
    </button>
  );
}
