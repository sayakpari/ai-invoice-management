import { useState } from 'react';
import { formatINR, formatMonth } from '../../utils/format';

/**
 * Monthly GST as stacked columns (CGST, SGST, IGST, cess), built from plain HTML — no chart library.
 *
 * Colours: the validated default categorical order (dataviz reference palette, slots 1–4: blue, orange,
 * aqua, yellow; adjacent-pair CVD ΔE ≥ 8). Slots 2–4 are below 3:1 contrast on white, so the exact
 * figures are ALWAYS shown in the table under the chart (relief rule) — colour never carries a number.
 * Marks: 2px white gap between stacked segments, 4px rounded top on each column, baseline at 0.
 * Hover / keyboard focus on a column shows its values.
 */
export const SERIES = [
  { key: 'cgst', label: 'CGST', color: '#257de0' },
  { key: 'sgst', label: 'SGST', color: '#f47230' },
  { key: 'igst', label: 'IGST', color: '#00b894' },
  { key: 'cess', label: 'Cess', color: '#f2a600' },
];

const total = (m) => SERIES.reduce((s, x) => s + (m[x.key] || 0), 0);

function niceMax(v) {
  if (v <= 0) return 100;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((n) => n >= v);
}

export default function GstMonthlyChart({ months }) {
  const [active, setActive] = useState(null);
  const max = niceMax(Math.max(...months.map(total), 0));
  const ticks = [0, 0.5, 1].map((f) => Math.round(max * f));
  const present = SERIES.filter((s) => months.some((m) => m[s.key]));
  const shown = present.length ? present : SERIES.slice(0, 2);

  return (
    <div>
      <ul className="mb-6 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600" aria-label="Legend">
        {shown.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
            {s.label}
          </li>
        ))}
      </ul>
      <div className="relative flex h-52 gap-2 pl-14" aria-hidden="false">
        {/* recessive grid + axis labels */}
        {ticks.map((t) => (
          <div key={t} className="pointer-events-none absolute left-0 right-0 flex items-center" style={{ bottom: `${(t / max) * 100}%` }} aria-hidden="true">
            <span className="w-14 -translate-y-1/2 pr-2 text-right text-[11px] tabular-nums text-slate-500">{formatINR(t, { whole: true })}</span>
            <span className={`flex-1 border-t ${t === 0 ? 'border-slate-300' : 'border-dashed border-slate-200'}`} />
          </div>
        ))}
        {months.map((m, i) => {
          const sum = total(m);
          return (
            <button
              key={m.month}
              type="button"
              className="group relative flex h-full min-w-0 flex-1 cursor-default flex-col justify-end rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
              onMouseEnter={() => setActive(i)}
              onMouseLeave={() => setActive((a) => (a === i ? null : a))}
              onFocus={() => setActive(i)}
              onBlur={() => setActive((a) => (a === i ? null : a))}
              aria-label={`${formatMonth(m.month)}: total GST ${formatINR(sum)}; ${SERIES.map((s) => `${s.label} ${formatINR(m[s.key] || 0)}`).join(', ')}`}
            >
              <span className="flex w-full flex-col-reverse gap-[2px] overflow-hidden rounded-t" style={{ height: `${(sum / max) * 100}%` }}>
                {SERIES.map((s) => (m[s.key] ? <span key={s.key} className="w-full shrink-0" style={{ background: s.color, flexGrow: m[s.key] }} /> : null))}
              </span>
              {active === i && (
                <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 w-44 -translate-x-1/2 rounded-lg border border-slate-200 bg-white p-2.5 text-left text-xs text-slate-700 shadow-lg">
                  <span className="block font-semibold text-slate-900">{formatMonth(m.month)}</span>
                  {SERIES.map((s) => (
                    <span key={s.key} className="mt-1 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />{s.label}</span>
                      <span className="tabular-nums">{formatINR(m[s.key] || 0)}</span>
                    </span>
                  ))}
                  <span className="mt-1.5 flex justify-between border-t border-slate-100 pt-1.5 font-semibold text-slate-900"><span>Total</span><span className="tabular-nums">{formatINR(sum)}</span></span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-2 pl-14 text-[11px] text-slate-500" aria-hidden="true">
        {months.map((m) => <span key={m.month} className="min-w-0 flex-1 truncate text-center">{formatMonth(m.month).replace(' 20', " '")}</span>)}
      </div>
    </div>
  );
}

/** The same numbers as an exact table (always shown: the accessible, precise view). */
export function GstMonthlyTable({ months }) {
  const sum = (k) => months.reduce((s, m) => s + (m[k] || 0), 0);
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <caption className="sr-only">GST by month (verified invoices, by invoice date)</caption>
        <thead className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th scope="col" className="py-2 pr-3">Month</th>
            <th scope="col" className="px-3 py-2 text-right">Taxable</th>
            {SERIES.map((s) => <th key={s.key} scope="col" className="px-3 py-2 text-right">{s.label}</th>)}
            <th scope="col" className="py-2 pl-3 text-right">Total GST</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 tabular-nums">
          {[...months].reverse().map((m) => (
            <tr key={m.month}>
              <th scope="row" className="whitespace-nowrap py-2 pr-3 text-left font-medium text-slate-900">{formatMonth(m.month)}</th>
              <td className="whitespace-nowrap px-3 py-2 text-right">{formatINR(m.taxableValue)}</td>
              {SERIES.map((s) => <td key={s.key} className="whitespace-nowrap px-3 py-2 text-right">{formatINR(m[s.key] || 0)}</td>)}
              <td className="whitespace-nowrap py-2 pl-3 text-right font-medium text-slate-900">{formatINR(total(m))}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-slate-300 font-semibold tabular-nums text-slate-900">
          <tr>
            <th scope="row" className="py-2 pr-3 text-left">Total</th>
            <td className="whitespace-nowrap px-3 py-2 text-right">{formatINR(sum('taxableValue'))}</td>
            {SERIES.map((s) => <td key={s.key} className="whitespace-nowrap px-3 py-2 text-right">{formatINR(sum(s.key))}</td>)}
            <td className="whitespace-nowrap py-2 pl-3 text-right">{formatINR(SERIES.reduce((a, s) => a + sum(s.key), 0))}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
