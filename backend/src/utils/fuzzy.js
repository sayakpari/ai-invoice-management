'use strict';
/** String normalisation and similarity helpers for vendor matching and duplicate detection. */

const COMPANY_SUFFIXES = /\b(m\/s|messrs|pvt|private|ltd|limited|llp|inc|co|company|corp|corporation|and|the|enterprises?)\b/g;

function normalizeName(s) {
  if (!s) return '';
  return String(s)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9/ ]+/g, ' ')
    .replace(COMPANY_SUFFIXES, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Invoice numbers: case-insensitive, ignore separators ("INV-001/24" == "inv 001 24"). */
function normalizeInvoiceNumber(s) {
  return s ? String(s).toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** 1.0 = identical, 0.0 = completely different. */
function similarity(a, b) {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  const max = Math.max(a.length, b.length);
  return 1 - levenshtein(a, b) / max;
}

/** Token-set similarity: robust to word order ("Sharma Traders" vs "Traders Sharma"). */
function nameSimilarity(a, b) {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return 0;
  const direct = similarity(na, nb);
  const sa = na.split(' ').sort().join(' ');
  const sb = nb.split(' ').sort().join(' ');
  return Math.max(direct, similarity(sa, sb));
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = { normalizeName, normalizeInvoiceNumber, levenshtein, similarity, nameSimilarity, escapeRegex };
