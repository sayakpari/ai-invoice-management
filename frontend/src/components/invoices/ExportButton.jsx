import { useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import Button from '../ui/Button';
import Spinner from '../ui/Spinner';
import { toApiError } from '../../api/client';

/**
 * "Export to Excel" button with its own busy and error state.
 * Props: label, run() → Promise<{ name, truncated }> (from api/exports.js).
 */
export default function ExportButton({ label = 'Export to Excel', run, variant = 'secondary' }) {
  const [state, setState] = useState({ busy: false, message: null, error: false });

  async function onClick() {
    setState({ busy: true, message: null, error: false });
    try {
      const r = await run();
      setState({ busy: false, error: false, message: r.truncated ? `Downloaded ${r.name} (first 10,000 rows only — narrow the filters for the rest).` : `Downloaded ${r.name}.` });
    } catch (err) {
      setState({ busy: false, error: true, message: `Export failed: ${toApiError(err).message}` });
    }
  }

  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <Button variant={variant} onClick={onClick} disabled={state.busy}>
        {state.busy ? <Spinner /> : <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />}
        {state.busy ? 'Preparing…' : label}
      </Button>
      {state.message && (
        <p role={state.error ? 'alert' : 'status'} className={`max-w-xs text-xs ${state.error ? 'text-red-700' : 'text-slate-600'}`}>{state.message}</p>
      )}
    </div>
  );
}
