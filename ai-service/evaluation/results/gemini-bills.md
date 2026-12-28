# AI reading test: 5 made-up bills, through the browser

Run on 2026-12-28 with `gemini-3.5-flash-lite` (the model name comes from Google's reply), prompt `extract-v1`.
Each bill in [`../bills/`](../bills/) was uploaded in Microsoft Edge once, and every value on the review screen was compared
with `../bills/expected.json` (buyer name and PO number are not on that screen, so they were compared through the API).

| Bill | Correct |
|---|---|
| 1-clear-photo | 37 / 37 |
| 2-tilted-photo | 37 / 37 |
| 3-scan | 45 / 45 |
| 4-multi-item | 117 / 117 |
| 5-wrong-tax | 37 / 37 |

Printed values read correctly: **246 / 246**. Values that are not on the bill and were correctly left empty: **27 / 27**.

| Field | Read correctly | Accuracy | Correctly left empty |
|---|---|---|---|
| Vendor name | 5 / 5 | 100% | - |
| Vendor GSTIN | 5 / 5 | 100% | - |
| Vendor address | 5 / 5 | 100% | - |
| Buyer name | 5 / 5 | 100% | - |
| Buyer GSTIN | 5 / 5 | 100% | - |
| Invoice number | 5 / 5 | 100% | - |
| Invoice date | 5 / 5 | 100% | - |
| Due date | 5 / 5 | 100% | - |
| Payment terms | 5 / 5 | 100% | - |
| PO number | 1 / 1 | 100% | 4 / 4 |
| Place of supply | 5 / 5 | 100% | - |
| Subtotal | not on any bill | - | 5 / 5 |
| Discount | not on any bill | - | 5 / 5 |
| Taxable value | 5 / 5 | 100% | - |
| CGST | 4 / 4 | 100% | 1 / 1 |
| SGST | 4 / 4 | 100% | 1 / 1 |
| IGST | 1 / 1 | 100% | 4 / 4 |
| Other charges | 1 / 1 | 100% | 4 / 4 |
| Round off | 2 / 2 | 100% | 3 / 3 |
| Grand total | 5 / 5 | 100% | - |
| Number of items | 5 / 5 | 100% | - |
| Item description | 21 / 21 | 100% | - |
| Item HSN/SAC | 21 / 21 | 100% | - |
| Item quantity | 21 / 21 | 100% | - |
| Item unit | 21 / 21 | 100% | - |
| Item rate | 21 / 21 | 100% | - |
| Item GST % | 21 / 21 | 100% | - |
| Item taxable value | 21 / 21 | 100% | - |
| Item total | 21 / 21 | 100% | - |

The wrong tax on bill 5 was copied as printed, and the GST check flagged it (`TAX_AMOUNT_MISMATCH`, ₹588.00 too much).

**What this does not show:** the "photos" and the "scan" are computer-made pictures (perspective, shadow, blur, noise and
specks added to a clean page), not real camera shots. There is no handwriting, crumpled paper, glare or thermal print.
Five bills, read once each, is a small check, not a measure of accuracy on real bills. The AI also reported 100%
confidence on all five, so its confidence figure has not been shown to warn about mistakes.

Matching: amounts to the paisa; text ignores only capital letters and extra spaces.
