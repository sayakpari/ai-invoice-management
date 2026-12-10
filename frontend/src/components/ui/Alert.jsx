import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

const STYLES = {
  error: { box: 'border-red-200 bg-red-50 text-red-800', Icon: AlertCircle, role: 'alert' },
  info: { box: 'border-sky-200 bg-sky-50 text-sky-800', Icon: Info, role: 'status' },
  success: { box: 'border-emerald-200 bg-emerald-50 text-emerald-800', Icon: CheckCircle2, role: 'status' },
};

/**
 * Message box. Errors use role="alert" (announced immediately by screen readers);
 * info/success use role="status" (announced politely).
 */
export default function Alert({ type = 'info', children }) {
  const { box, Icon, role } = STYLES[type];
  return (
    <div role={role} className={`flex gap-2.5 rounded-lg border px-3.5 py-3 text-sm ${box}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}
