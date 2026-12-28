import { Link } from 'react-router';

/** One headline number. tone colours only the small accent, never the number. Optional `to` makes it a link. */
export default function StatTile({ label, value, sub, tone = 'neutral', to }) {
  const accent = { neutral: 'bg-slate-300', danger: 'bg-red-500', warning: 'bg-amber-500', success: 'bg-emerald-500', brand: 'bg-brand-600' }[tone];
  const body = (
    <>
      <p className="flex items-center gap-2 text-sm text-slate-600"><span className={`h-2 w-2 rounded-full ${accent}`} aria-hidden="true" />{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-slate-900">{value}</p>
      {sub && <p className="mt-1 text-xs text-slate-500">{sub}</p>}
    </>
  );
  const cls = 'block rounded-xl border border-slate-200 bg-white p-4 shadow-sm';
  return to ? <Link to={to} className={`${cls} hover:border-brand-200`}>{body}</Link> : <div className={cls}>{body}</div>;
}
