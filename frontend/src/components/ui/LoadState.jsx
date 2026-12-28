import { AlertTriangle } from 'lucide-react';
import Spinner from './Spinner';
import Button from './Button';

/** Inline "Loading…" block for a page or panel. */
export function Loading({ label = 'Loading…' }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white px-6 py-12 text-sm text-slate-600">
      <Spinner className="h-5 w-5 text-brand-600" /> {label}
    </div>
  );
}

/** Error block with a retry button. Props: error ({ message }), onRetry, title. */
export function LoadError({ error, onRetry, title = 'Could not load this page' }) {
  return (
    <div role="alert" className="flex flex-col items-center rounded-xl border border-red-200 bg-red-50 px-6 py-10 text-center">
      <AlertTriangle className="h-6 w-6 text-red-600" aria-hidden="true" />
      <h2 className="mt-3 text-base font-semibold text-red-900">{title}</h2>
      <p className="mt-1 max-w-md text-sm text-red-800">{error?.message || 'Something went wrong.'}</p>
      {onRetry && <Button variant="secondary" className="mt-5" onClick={() => onRetry()}>Try again</Button>}
    </div>
  );
}

/** White panel used for page sections. */
export function Card({ title, actions, children, className = '', bodyClassName = 'p-4 sm:p-6', headingLevel: H = 'h2' }) {
  return (
    <section className={`rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-6">
          {title && <H className="text-sm font-semibold text-slate-900">{title}</H>}
          {actions}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}
