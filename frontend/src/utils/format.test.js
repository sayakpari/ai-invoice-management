import { describe, test, expect } from 'vitest';
import { formatINR, parseRupees, paiseToInput, formatDate, parseDisplayDate, formatMonth } from './format';

describe('Indian formats', () => {
  test('money in lakh/crore grouping with ₹', () => {
    expect(formatINR(1180000)).toBe('₹11,800.00');
    expect(formatINR(1234567890)).toBe('₹1,23,45,678.90');
    expect(formatINR(null)).toBe('—');
    expect(formatINR(12345600, { whole: true })).toBe('₹1,23,456');
  });

  test('rupee input is parsed exactly to paise', () => {
    expect(parseRupees('11,800.50')).toEqual({ value: 1180050 });
    expect(parseRupees('₹ 0.1')).toEqual({ value: 10 });
    expect(parseRupees('')).toEqual({ value: null });
    expect(parseRupees('1.234').error).toBeTruthy();
    expect(parseRupees('-5').error).toBeTruthy();
    expect(parseRupees('-5', { allowNegative: true })).toEqual({ value: -500 });
    expect(paiseToInput(-50)).toBe('-0.50');
  });

  test('dates are DD/MM/YYYY and impossible dates are refused', () => {
    expect(formatDate('2026-03-05')).toBe('05/03/2026');
    expect(formatDate('2026-03-05T00:00:00.000Z')).toBe('05/03/2026');
    expect(parseDisplayDate('5/3/2026')).toEqual({ value: '2026-03-05' });
    expect(parseDisplayDate('31/02/2026').error).toBe('This date does not exist');
    expect(parseDisplayDate('2026-03-05').error).toBe('Use DD/MM/YYYY');
    expect(formatMonth('2026-11')).toMatch(/Nov/);
  });
});
