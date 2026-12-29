import { FileText } from 'lucide-react';

/** Product name and logo mark (top of the sidebar and the mobile menu). */
export default function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white">
        <FileText className="h-4.5 w-4.5" aria-hidden="true" />
      </div>
      <div className="leading-tight">
        <p className="text-sm font-semibold text-slate-900">AI Invoice Management</p>
        <p className="text-xs text-slate-500">GST invoice management</p>
      </div>
    </div>
  );
}
