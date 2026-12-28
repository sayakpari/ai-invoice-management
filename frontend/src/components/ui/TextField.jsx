/**
 * Labelled input with an optional hint, warning and error message.
 * The label is linked with htmlFor/id, and hint/warning/error with aria-describedby, so screen readers
 * read them together; aria-invalid marks a field with an error.
 *
 * Props: id, label, error (red, blocks saving), warning (amber, e.g. "AI unsure" — informs only),
 * hint, trailing (e.g. a show/hide button inside the field), plus any <input> props.
 */
export default function TextField({ id, label, error, warning, hint, trailing, className = '', ...inputProps }) {
  const describedBy = [hint && !error && `${id}-hint`, warning && `${id}-warning`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  const ring = error
    ? 'border-red-400 focus:border-red-500 focus:ring-red-100'
    : warning
      ? 'border-amber-400 bg-amber-50/40 focus:border-amber-500 focus:ring-amber-100'
      : 'border-slate-300 focus:border-brand-500 focus:ring-brand-100';
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">{label}</label>
      <div className="relative mt-1.5">
        <input
          id={id}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          className={[
            'block h-10 w-full rounded-lg border bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400',
            'focus:outline-none focus:ring-2 disabled:bg-slate-50 disabled:text-slate-500',
            ring,
            trailing ? 'pr-11' : '',
          ].join(' ')}
          {...inputProps}
        />
        {trailing && <div className="absolute inset-y-0 right-0 flex items-center pr-1">{trailing}</div>}
      </div>
      {hint && !error && <p id={`${id}-hint`} className="mt-1.5 text-xs text-slate-500">{hint}</p>}
      {warning && <p id={`${id}-warning`} className="mt-1.5 text-xs font-medium text-amber-700">{warning}</p>}
      {error && <p id={`${id}-error`} className="mt-1.5 text-xs font-medium text-red-600">{error}</p>}
    </div>
  );
}
