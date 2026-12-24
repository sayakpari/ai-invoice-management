import { useEffect, useState } from 'react';
import { ExternalLink, FileX } from 'lucide-react';
import Spinner from '../ui/Spinner';
import { getInvoiceDocument } from '../../api/invoices';
import { toApiError } from '../../api/client';
import { buttonClasses } from '../ui/Button';

/**
 * Shows the uploaded PDF or photo. The file is private: it is fetched WITH the sign-in token
 * (GET /api/invoices/:id/document) and shown from a temporary in-browser URL that is released on unmount.
 * Phones often cannot show a PDF inside a page, so "Open in a new tab" is always offered.
 */
export default function DocumentViewer({ invoiceId, document: doc }) {
  const [state, setState] = useState({ url: null, error: null, loading: true });

  useEffect(() => {
    if (!doc?.available) {
      setState({ url: null, error: null, loading: false });
      return undefined;
    }
    const controller = new AbortController();
    let url = null;
    setState({ url: null, error: null, loading: true });
    getInvoiceDocument(invoiceId, { signal: controller.signal })
      .then((blob) => {
        url = URL.createObjectURL(blob);
        setState({ url, error: null, loading: false });
      })
      .catch((err) => {
        if (!controller.signal.aborted) setState({ url: null, error: toApiError(err), loading: false });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [invoiceId, doc?.available]);

  const isPdf = doc?.mimeType === 'application/pdf';

  return (
    <section aria-label="Original document" className="flex h-[60vh] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:sticky lg:top-20 lg:h-[calc(100vh-7rem)]">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
        <h2 className="truncate text-sm font-semibold text-slate-900" title={doc?.originalName}>{doc?.originalName || 'Document'}</h2>
        {state.url && (
          <a href={state.url} target="_blank" rel="noopener noreferrer" className={buttonClasses({ variant: 'ghost', size: 'sm' })}>
            <ExternalLink className="h-4 w-4" aria-hidden="true" /> Open in a new tab
          </a>
        )}
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center bg-slate-100">
        {state.loading && <p role="status" className="flex items-center gap-2 text-sm text-slate-600"><Spinner /> Loading document…</p>}
        {!state.loading && !doc?.available && (
          <p className="flex flex-col items-center gap-2 px-6 text-center text-sm text-slate-600">
            <FileX className="h-6 w-6" aria-hidden="true" />
            The original file is no longer stored (document retention setting). The saved details are kept.
          </p>
        )}
        {state.error && <p role="alert" className="px-6 text-center text-sm text-red-700">Could not load the document: {state.error.message}</p>}
        {state.url && (isPdf
          ? <iframe title="Invoice document" src={state.url} className="h-full w-full border-0" />
          : <img src={state.url} alt="Invoice document" className="max-h-full max-w-full object-contain" />)}
      </div>
    </section>
  );
}
