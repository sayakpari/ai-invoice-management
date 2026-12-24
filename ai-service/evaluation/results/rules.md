# Extraction evaluation — Rule-based fallback (no AI)

Run at (UTC): 2026-12-24 16:47

Samples: 5 fictional invoices (`evaluation/samples/`). Errors: 0.
Fields correct overall: **85 / 85 (100%)**. Invoices with every field correct: 5 / 5.

Five invoices is a smoke test, not a benchmark: one mistake moves a field by 20 points.

**Read this before trusting the number:** the samples are clean digital PDFs with standard labels ("Invoice No:", "Grand Total:"), which is exactly what the rule-based parser looks for. Real invoices (scans, photos, unusual layouts) will score lower. This says nothing about Gemini's accuracy.

| Field | Correct | Accuracy |
|---|---|---|
| vendor.name | 5 / 5 | 100% |
| vendor.gstin | 5 / 5 | 100% |
| customer.name | 5 / 5 | 100% |
| customer.gstin | 5 / 5 | 100% |
| invoiceNumber | 5 / 5 | 100% |
| invoiceDate | 5 / 5 | 100% |
| dueDate | 5 / 5 | 100% |
| taxableValue | 5 / 5 | 100% |
| cgst | 5 / 5 | 100% |
| sgst | 5 / 5 | 100% |
| igst | 5 / 5 | 100% |
| cess | 5 / 5 | 100% |
| discount | 5 / 5 | 100% |
| roundOff | 5 / 5 | 100% |
| grandTotal | 5 / 5 | 100% |
| items.count | 5 / 5 | 100% |
| items.lineAmounts | 5 / 5 | 100% |

## Matching rules

- Amounts are exact paise. For CGST/SGST/IGST/cess/discount/round-off, 0 and "not present" are the same.
- Names ignore case, spacing and punctuation. GSTIN and invoice number ignore case and spaces. Dates must be exact.
- Line amounts: the set of line taxable values (or line totals) must match.
