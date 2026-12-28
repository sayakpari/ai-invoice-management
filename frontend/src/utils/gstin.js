import { states } from '../data/gst-state-codes.json';

/**
 * Same structure and state-code list as backend/src/utils/gstin.js (the checksum is left to the backend).
 */
const GSTIN_SHAPE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][A-Z0-9][0-9A-Z]$/;
const STATE_CODES = new Set(states.map((s) => s.code));

export function normalizeGstin(v) {
  return (v || '').toUpperCase().replace(/\s/g, '');
}

export const hasGstinShape = (g) => GSTIN_SHAPE.test(g);

/** Message for a normalised GSTIN that cannot be right, or null. */
export function gstinProblem(g) {
  if (!hasGstinShape(g)) return 'GSTIN must be 15 characters, e.g. 27AAPFU0939F1ZV';
  if (!STATE_CODES.has(g.slice(0, 2))) return `GSTIN state code ${g.slice(0, 2)} does not exist`;
  return null;
}
