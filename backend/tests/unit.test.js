'use strict';
const h = require('./helpers');
const { rupeesToPaise, formatINR } = require('../src/utils/money');
const { isValidGstin } = require('../src/utils/gstin');
const { normalizeName, nameSimilarity, normalizeInvoiceNumber } = require('../src/utils/fuzzy');
const { todayIST, parseDateOnly } = require('../src/utils/dates');
const { fromWire, toWire, diffFields } = require('../src/utils/invoiceData');
const { sniffMime } = require('../src/middleware/upload');
const { stripDangerousKeys } = require('../src/middleware/security');
const { paymentStatusFor } = require('../src/services/invoiceService');

const { expect, describe, test } = h;

describe('money (integer paise)', () => {
  test('parses rupee strings without floating-point error', () => {
    expect(rupeesToPaise('0.1')).toBe(10);
    expect(rupeesToPaise('0.29')).toBe(29); // 0.29*100 = 28.999999999999996 in float
    expect(rupeesToPaise('1,18,000.50')).toBe(11800050);
    expect(rupeesToPaise('₹ 99')).toBe(9900);
    expect(rupeesToPaise('10.005')).toBe(1001); // half-up
    expect(rupeesToPaise('-5.5')).toBe(-550);
    expect(rupeesToPaise('')).toBeNull();
    expect(() => rupeesToPaise('12abc')).toThrow();
  });

  test('formats with Indian digit grouping', () => {
    expect(formatINR(1180000)).toBe('₹11,800.00');
    expect(formatINR(1234567890)).toBe('₹1,23,45,678.90');
    expect(formatINR(5)).toBe('₹0.05');
    expect(formatINR(-20000)).toBe('-₹200.00');
  });

  test('payment status derivation', () => {
    expect(paymentStatusFor(1000, 0)).toBe('unpaid');
    expect(paymentStatusFor(1000, 1)).toBe('partially_paid');
    expect(paymentStatusFor(1000, 1000)).toBe('paid');
  });
});

describe('GSTIN checksum', () => {
  test('accepts valid and rejects invalid GSTINs', () => {
    expect(isValidGstin('27AAPFU0939F1ZV')).toBe(true); // well-known valid sample
    expect(isValidGstin(h.GSTIN.vendorKA)).toBe(true);
    expect(isValidGstin('27aapfu0939f1zv')).toBe(true); // case-insensitive
    expect(isValidGstin('27AAPFU0939F1ZX')).toBe(false); // wrong check digit
    expect(isValidGstin('27AAPFU0939F1Z')).toBe(false); // too short
    expect(isValidGstin('ZZAAPFU0939F1ZV')).toBe(false);
    expect(isValidGstin(null)).toBe(false);
  });
});

describe('fuzzy matching helpers', () => {
  test('normalises company names and invoice numbers', () => {
    expect(normalizeName('M/s. Sharma Traders Pvt. Ltd.')).toBe('sharma traders');
    expect(normalizeInvoiceNumber('inv/2026-001')).toBe('INV2026001');
    expect(nameSimilarity('Sharma Traders', 'SHARMA TRADERS PRIVATE LIMITED')).toBe(1);
    expect(nameSimilarity('Sharma Traders', 'Gupta Electricals')).toBeLessThan(0.5);
  });
});

describe('dates (IST calendar days)', () => {
  test('todayIST rolls over at IST midnight, not UTC midnight', () => {
    expect(todayIST(new Date('2026-12-09T18:29:00Z')).toISOString()).toBe('2026-12-09T00:00:00.000Z');
    expect(todayIST(new Date('2026-12-09T18:31:00Z')).toISOString()).toBe('2026-12-10T00:00:00.000Z');
    expect(() => parseDateOnly('2026-02-30')).toThrow();
  });
});

describe('invoice data sanitisation', () => {
  test('drops unknown fields and coerces bad types to null', () => {
    const d = fromWire({ invoiceNumber: '  INV-1 ', grandTotal: 12.5, cgst: '100', evil: { $where: 'x' }, vendor: { name: 'A', gstin: '27aapfu0939f1zv', hack: 1 }, invoiceDate: 'garbage' });
    expect(d.invoiceNumber).toBe('INV-1');
    expect(d.grandTotal).toBeNull(); // not integer paise
    expect(d.cgst).toBeNull();
    expect(d.evil).toBeUndefined();
    expect(d.vendor).toEqual({ name: 'A', gstin: '27AAPFU0939F1ZV', address: null, email: null, phone: null });
    expect(d.invoiceDate).toBeNull();
    expect(toWire(fromWire({ invoiceDate: '2026-11-01' })).invoiceDate).toBe('2026-11-01');
  });

  test('diffFields reports nested changes', () => {
    expect(diffFields({ a: 1, vendor: { name: 'x', gstin: 'g' } }, { a: 2, vendor: { name: 'y', gstin: 'g' } })).toEqual(['a', 'vendor.name']);
  });
});

describe('upload & input security helpers', () => {
  test('magic-byte sniffing', () => {
    expect(sniffMime(h.PDF_BYTES)).toBe('application/pdf');
    expect(sniffMime(h.PNG_BYTES)).toBe('image/png');
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]))).toBe('image/jpeg');
    expect(sniffMime(Buffer.from('GIF89a..........'))).toBeNull();
  });

  test('strips operator keys recursively', () => {
    expect(stripDangerousKeys({ a: 1, $gt: 2, nested: { 'x.y': 1, ok: { $ne: 1, keep: true } } })).toEqual({ a: 1, nested: { ok: { keep: true } } });
  });
});
