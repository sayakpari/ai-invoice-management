import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { UploadCloud, FileText, CheckCircle2, AlertCircle, X } from 'lucide-react';
import Button from '../ui/Button';
import { uploadInvoice, checkUploadFile, ACCEPT_ATTR, MAX_UPLOAD_MB } from '../../api/invoices';
import { toApiError } from '../../api/client';
import { formatBytes } from '../../utils/format';

let nextId = 0;

/**
 * Upload PDFs and photos. Files are sent ONE AT A TIME (each one starts an AI extraction on the server).
 * Each file shows its own progress bar and its own error, so one bad file never hides the others.
 *
 * Props: onUploaded(invoiceSummary) — called after each successful upload (the list refreshes).
 */
export default function UploadPanel({ onUploaded }) {
  const inputRef = useRef(null);
  const [queue, setQueue] = useState([]);
  const [dragging, setDragging] = useState(false);
  const busyRef = useRef(false);
  const pendingRef = useRef([]);

  const patch = (id, changes) => setQueue((q) => q.map((it) => (it.id === id ? { ...it, ...changes } : it)));

  async function drain() {
    if (busyRef.current) return;
    busyRef.current = true;
    while (pendingRef.current.length) {
      const item = pendingRef.current.shift();
      patch(item.id, { state: 'uploading', progress: 0 });
      try {
        const summary = await uploadInvoice(item.file, { onProgress: (p) => patch(item.id, { progress: p }) });
        // Stored, but not read: an AI reading limit was reached. The details can still be typed in.
        const unread = summary.status === 'failed' ? summary.processingError || 'The AI could not read it.' : null;
        patch(item.id, { state: 'done', progress: 100, invoice: summary, unread });
        onUploaded?.(summary);
      } catch (err) {
        patch(item.id, { state: 'error', error: toApiError(err).message });
      }
    }
    busyRef.current = false;
  }

  function addFiles(fileList) {
    const items = Array.from(fileList || []).map((file) => {
      const problem = checkUploadFile(file);
      return { id: (nextId += 1), file, progress: 0, state: problem ? 'error' : 'waiting', error: problem };
    });
    if (!items.length) return;
    setQueue((q) => [...items, ...q].slice(0, 30));
    pendingRef.current.push(...items.filter((i) => i.state === 'waiting'));
    drain();
  }

  return (
    <section aria-labelledby="upload-heading" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <h2 id="upload-heading" className="text-sm font-semibold text-slate-900">Upload invoices</h2>
      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
        className={`mt-3 flex flex-col items-center rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors ${dragging ? 'border-brand-500 bg-brand-50' : 'border-slate-300'}`}
      >
        <UploadCloud className="h-8 w-8 text-slate-400" aria-hidden="true" />
        <p className="mt-2 text-sm text-slate-700">
          <span className="hidden sm:inline">Drag PDFs or photos here, or </span>
          <Button variant="secondary" size="sm" className="mx-1 inline-flex" onClick={() => inputRef.current?.click()}>
            Choose files
          </Button>
        </p>
        <p id="upload-hint" className="mt-2 text-xs text-slate-500">PDF, JPG or PNG · up to {MAX_UPLOAD_MB} MB each · phone photos work best flat and well lit</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT_ATTR}
          className="sr-only"
          aria-label="Choose invoice files"
          aria-describedby="upload-hint"
          tabIndex={-1}
          onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }}
        />
      </div>

      {queue.length > 0 && (
        <ul className="mt-4 space-y-2" aria-label="Uploads">
          {queue.map((it) => (
            <li key={it.id} className="rounded-lg border border-slate-200 px-3 py-2.5">
              <div className="flex items-center gap-3">
                {it.state === 'done' ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
                  : it.state === 'error' ? <AlertCircle className="h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
                    : <FileText className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-900">{it.file.name}</p>
                  <p className="text-xs text-slate-500">
                    {formatBytes(it.file.size)}
                    {' · '}
                    {it.state === 'waiting' && 'Waiting…'}
                    {it.state === 'uploading' && `Uploading ${it.progress}%`}
                    {it.state === 'done' && !it.unread && 'Uploaded — the AI is reading it'}
                    {it.unread && <span className="font-medium text-amber-700" role="alert">Saved, but not read by the AI. {it.unread} Or open it and type the details in.</span>}
                    {it.state === 'error' && <span className="font-medium text-red-700" role="alert">{it.error}</span>}
                  </p>
                </div>
                {it.state === 'done' && it.invoice?.id && (
                  <Link to={`/invoices/${it.invoice.id}`} className="shrink-0 text-sm font-medium text-brand-700 hover:underline">Open</Link>
                )}
                {(it.state === 'done' || it.state === 'error') && (
                  <button
                    type="button"
                    onClick={() => setQueue((q) => q.filter((x) => x.id !== it.id))}
                    aria-label={`Dismiss ${it.file.name}`}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
              {(it.state === 'uploading' || it.state === 'waiting') && (
                <div
                  role="progressbar"
                  aria-label={`Uploading ${it.file.name}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={it.progress}
                  className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"
                >
                  <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${it.progress}%` }} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
