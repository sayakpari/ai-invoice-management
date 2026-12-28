import { describe, test, expect } from 'vitest';
import { states } from '../data/gst-state-codes.json';
import { gstinProblem, normalizeGstin } from './gstin';

describe('GSTIN checks in the browser', () => {
  test('accepts every official state code and refuses unknown ones', () => {
    for (const { code } of states) expect(gstinProblem(`${code}AAPFU0939F1ZV`)).toBeNull();
    for (const code of ['00', '39', '45', '98']) {
      expect(gstinProblem(`${code}AAPFU0939F1ZV`)).toBe(`GSTIN state code ${code} does not exist`);
    }
  });

  test('refuses a wrong shape', () => {
    expect(gstinProblem('27ABC')).toMatch(/15 characters/);
    expect(gstinProblem(normalizeGstin(' 27aapfu0939f1zv '))).toBeNull();
  });
});
