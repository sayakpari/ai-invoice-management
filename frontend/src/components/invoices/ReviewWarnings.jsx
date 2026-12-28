import { Link } from 'react-router';
import { AlertTriangle, Copy, Gauge, Info, XCircle } from 'lucide-react';
import { fieldLabel } from './reviewForm';
import { formatPercent } from '../../utils/format';

export const LOW_CONFIDENCE = 0.7; // same threshold as the AI service (UNCERTAIN_BELOW)

/** Fields the AI was unsure about and that nobody has corrected yet. */
export function unsureFields(detail) {
  const ex = detail?.extraction || {};
  const corrected = new Set(detail?.correctedFields || []);
  const fromConf = Object.entries(ex.fieldConfidence || {}).filter(([, c]) => c < LOW_CONFIDENCE).map(([f]) => f);
  return [...new Set([...(ex.uncertainFields || []), ...fromConf])].filter((f) => !corrected.has(f));
}

function Box({ tone, icon: Icon, title, children }) {
  const tones = {
    danger: 'border-red-200 bg-red-50 text-red-900',
    warning: 'border-amber-200 bg-amber-50 text-amber-900',
    info: 'border-sky-200 bg-sky-50 text-sky-900',
  };
  return (
    <div className={`rounded-lg border px-4 py-3 text-sm ${tones[tone]}`}>
      <p className="flex items-center gap-2 font-semibold"><Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{title}</p>
      <div className="mt-1.5 space-y-1">{children}</div>
    </div>
  );
}

/**
 * Everything a reviewer should look at before verifying:
 *  - low AI confidence (overall and per field),
 *  - possible / exact duplicates (with links to the other invoice),
 *  - GST validation results: totals, tax split, GSTIN checks (errors, warnings, notes),
 *  - extraction warnings from the AI service.
 */
export default function ReviewWarnings({ detail }) {
  const ex = detail.extraction || {};
  const unsure = unsureFields(detail);
  const issues = detail.validation?.issues || [];
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  const notes = issues.filter((i) => i.severity === 'info');
  const dup = detail.duplicate || {};
  const lowOverall = ex.confidence != null && ex.confidence < LOW_CONFIDENCE;

  const boxes = [];
  if (dup.status && dup.status !== 'none') {
    boxes.push(
      <Box key="dup" tone={dup.status === 'exact' ? 'danger' : 'warning'} icon={Copy} title={dup.status === 'exact' ? 'This looks like a duplicate' : 'Possible duplicate'}>
        <ul className="list-disc space-y-1 pl-5">
          {(dup.candidates || []).map((c) => (
            <li key={c.invoiceId}>
              <Link to={`/invoices/${c.invoiceId}`} className="font-medium underline">{c.invoiceNumber || 'Another invoice'}</Link>
              {c.vendorName && <> from {c.vendorName}</>}
              {' '}— {c.matchedFields?.includes('identicalFile') ? 'the same file was uploaded before' : `matches on ${(c.matchedFields || []).map((f) => fieldLabel(f === 'vendorGstin' ? 'vendor.gstin' : f === 'vendorName' ? 'vendor.name' : f).toLowerCase()).join(', ') || 'several fields'}`}
              {c.score != null && c.score < 1 && <> ({formatPercent(c.score)} similar)</>}
            </li>
          ))}
        </ul>
        {dup.acknowledgedAt && <p className="text-xs">Confirmed as not a duplicate when it was verified.</p>}
      </Box>,
    );
  }
  if (errors.length) {
    boxes.push(
      <Box key="err" tone="danger" icon={XCircle} title={`GST and totals check: ${errors.length} error${errors.length > 1 ? 's' : ''}`}>
        <ul className="list-disc space-y-1 pl-5">{errors.map((i, n) => <li key={`${i.code}-${n}`}>{i.message}</li>)}</ul>
      </Box>,
    );
  }
  if (lowOverall || unsure.length) {
    boxes.push(
      <Box key="conf" tone="warning" icon={Gauge} title={lowOverall ? `Low AI confidence (${formatPercent(ex.confidence)})` : 'The AI was unsure about some fields'}>
        {unsure.length > 0 && <p>Compare these with the document: {unsure.map(fieldLabel).join(', ')}.</p>}
        {lowOverall && !unsure.length && <p>Check every field against the document.</p>}
      </Box>,
    );
  }
  if (warnings.length) {
    boxes.push(
      <Box key="warn" tone="warning" icon={AlertTriangle} title={`${warnings.length} warning${warnings.length > 1 ? 's' : ''}`}>
        <ul className="list-disc space-y-1 pl-5">{warnings.map((i, n) => <li key={`${i.code}-${n}`}>{i.message}</li>)}</ul>
      </Box>,
    );
  }
  const infoLines = [...notes.map((i) => i.message), ...(ex.warnings || [])];
  if (detail.validation?.status === 'unavailable') infoLines.unshift(detail.status === 'review_required'
    ? 'The GST check has not run yet (the AI service did not answer). It runs again when you verify.'
    : 'The GST check could not run (the AI service did not answer). Check the totals yourself.');
  if (infoLines.length) {
    boxes.push(
      <Box key="info" tone="info" icon={Info} title="Notes">
        <ul className="list-disc space-y-1 pl-5">{infoLines.map((m, n) => <li key={n}>{m}</li>)}</ul>
      </Box>,
    );
  }

  if (!boxes.length) return null;
  return <div className="space-y-3" aria-label="Review warnings">{boxes}</div>;
}
