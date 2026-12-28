import { describe, test, expect } from 'vitest';
import { toForm, fromForm, quickTotals, fieldLabel, newItem } from './reviewForm';
import { invoiceData } from '../../test/invoiceFixtures';

describe('review form conversion', () => {
  test('round trip keeps every value exactly (paise, dates, items)', () => {
    const data = invoiceData({ roundOff: -50, discount: 1 });
    const form = toForm(data);
    expect(form.grandTotal).toBe('11800.00');
    expect(form.roundOff).toBe('-0.50');
    expect(form.invoiceDate).toBe('01/11/2026');
    const back = fromForm(form);
    expect(back.errors).toEqual({});
    expect(back.data).toMatchObject({
      grandTotal: 1180000, roundOff: -50, discount: 1, invoiceDate: '2026-11-01', dueDate: '2026-12-01',
      vendor: { name: 'Sharma Traders', gstin: '27AAPFU0939F1ZV' },
    });
    expect(back.data.items[0]).toMatchObject({ quantity: 100, unitPrice: 10000, taxRate: 18, lineTotal: 1180000 });
  });

  test('missing values become null, not 0', () => {
    const { data } = fromForm(toForm({ items: [] }));
    expect(data.grandTotal).toBeNull();
    expect(data.vendor.gstin).toBeNull();
    expect(data.invoiceDate).toBeNull();
  });

  test('a supplier GSTIN with an unknown state code can still be saved, so the GST check can flag it', () => {
    const form = toForm(invoiceData());
    form.vendor.gstin = '45aapfu0939f1zv';
    const { data, errors } = fromForm(form);
    expect(errors).toEqual({});
    expect(data.vendor.gstin).toBe('45AAPFU0939F1ZV');
  });

  test('bad input is reported per field and nothing is sent', () => {
    const form = toForm(invoiceData());
    form.vendor.gstin = '27ABC';
    form.grandTotal = '12,34.5.6';
    form.invoiceDate = '31/02/2026';
    form.roundOff = '-1';
    form.discount = '-1';
    form.items = [{ ...newItem(), taxRate: '180' }];
    const { data, errors } = fromForm(form);
    expect(data).toBeNull();
    expect(Object.keys(errors).sort()).toEqual(['discount', 'grandTotal', 'invoiceDate', 'items.0.taxRate', 'vendor.gstin']);
  });

  test('GSTIN is upper-cased and spaces removed; due date before invoice date is caught', () => {
    const form = toForm(invoiceData());
    form.vendor.gstin = ' 27aapfu0939f1zv ';
    expect(fromForm(form).data.vendor.gstin).toBe('27AAPFU0939F1ZV');
    form.dueDate = '01/10/2026';
    expect(fromForm(form).errors.dueDate).toMatch(/before the invoice date/);
  });

  test('quick totals check', () => {
    const form = toForm(invoiceData());
    expect(quickTotals(form)).toEqual({ computed: 1180000, grandTotal: 1180000, difference: 0 });
    form.grandTotal = '12000';
    expect(quickTotals(form).difference).toBe(20000);
    form.taxableValue = '';
    expect(quickTotals(form)).toBeNull();
  });

  test('field labels for warnings', () => {
    expect(fieldLabel('vendor.gstin')).toBe('Vendor GSTIN');
    expect(fieldLabel('items.1.taxRate')).toBe('Item 2 tax rate (%)');
  });
});
