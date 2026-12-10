# Testing

All numbers below come from actual runs on 2026-12-10. Re-run the commands to reproduce.

## How to run

| Suite | Command | Needs |
|---|---|---|
| Backend | `cd backend && npm test` | Node 20+ (downloads a MongoDB binary on first run via mongodb-memory-server) |
| AI service | `cd ai-service && uv run python -m pytest -q` | uv (Python 3.12). On Windows use `python -m pytest`; the `pytest.exe` shim may be blocked by Application Control |
| Integration (real HTTP, no mocks) | terminal 1: `cd ai-service && INTERNAL_API_KEY=<k> uv run python -m uvicorn main:app --port 8000`  ·  terminal 2: `cd backend && AI_SERVICE_KEY=<k> npm run test:integration` | both services; any random `<k>` used on both sides |

## Results

| Suite | Result |
|---|---|
| Backend (`node:test`) | **88 / 88 passed** |
| AI service (pytest) | **84 / 84 passed** |
| Integration (backend ↔ ai-service, no LLM key) | **19 / 19 checks passed** |

## What is covered

### Backend (`backend/tests/`)
- `auth.test.js` — registration validation, duplicate email, hashing, login without account enumeration, token revocation on logout, forged tokens, reset flow (single-use token), password change.
- `isolation.test.js` — cross-business read/edit/verify/reject/reprocess/download/delete/pay attempts all return 404; lists and analytics contain only own data; client-supplied `businessId` ignored or rejected; operator-injection payloads; conversation isolation; RBAC (accountant limits, deactivation kills sessions, last owner protected, admin vs business separation, admin sees metadata only).
- `invoices.test.js` — upload validation (types, spoofed content, size), extraction → review → verify, raw vs corrected data, optimistic concurrency, required fields, validation acknowledgement, vendor linking, AI failure + retry, AI unreachable, manual entry, reject, delete (document removed), search, filters, sorting, pagination.
- `payments.test.js` — partial/full payments, over-payment rejection, **10 concurrent payments cannot over-pay**, integer-paise validation, verified-only, payment deletion restores balance, history filters, dashboard totals reconcile.
- `duplicates.test.js` — exact / identical-file / fuzzy scoring, workflow acknowledgement, never auto-deleted, no cross-business matching.
- `reminders.test.js` — reminder stages, idempotency under re-runs and concurrent runs, paid invoices skipped, consent gating, retry with backoff, "skipped" when SMTP is not configured, notification API.
- `chat.test.js` — exact DB figures, business-scoped facts passed to the answer step, unknown vendor, malicious plan fields stripped, keyword retrieval scoped by business, conversation history, template fallback, RAG chunking and local cosine retrieval.
- `unit.test.js` — paise parsing/formatting, GSTIN checksum, fuzzy matching, IST dates, data sanitisation, magic bytes, key stripping.

The AI service is mocked in these tests; field-confidence fixtures use the real dotted-key format.

### AI service (`ai-service/tests/`)
- `test_validation.py` (17) — includes the spec example (₹10,000 + ₹900 + ₹900 vs ₹12,000 → ₹200 arithmetic error), rounding tolerance, round-off line, CGST≠SGST, intra/inter-state treatment, mixed tax types, line-item and mixed-rate checks, invalid/mismatched GSTINs, missing fields, nil-tax and unregistered-supplier explanations, discount-after-tax, disclaimer wording.
- `test_extraction.py` (21) — LLM path with exact rupee→paise conversion, image handling, missing fields stay null, uncertainty from the model and from checksum/arithmetic checks, invalid dates dropped, blurry-image low confidence, non-invoice rejection, LLM failure fallback (PDF) vs clear error (image), schema-violating model output, prompt-injection clause, rule parser on a real PDF, scanned PDF without OCR, non-invoice text, corrupt/unsupported files, alternative labels, no invented totals, day-first dates.
- `test_chat.py` (28) — rule planner on all eight example questions from the spec plus lookups/help/off-topic, date and amount parsing, fuzzy vendor matching, LLM plan validation (extra fields dropped, invalid intent → rules), grounded answers accepted, **four kinds of ungrounded answers rejected**, empty results never sent to the LLM, outage fallback, document-fence escaping.
- `test_api.py` (11) — internal-key auth, response shapes, error format, size limit, 422 on malformed input, 503 for embeddings without a provider, production refuses to run without a key.
- `test_contract.py` (7) — reads the backend source and checks field names, intents, plan keys, validation-issue shape/enums, extraction methods and endpoint paths. Verified to fail when a backend intent is renamed.

### Integration (`backend/scripts/integration-check.js`)
Real Express app + in-memory MongoDB + real ai-service over HTTP, using the synthetic fixture
`backend/tests/fixtures/sample-invoice.pdf`: health, wrong-key rejection, upload → extraction → validation,
₹200 mismatch on edit, verify, partial payment, chat outstanding answer with the exact figure and source,
document search, unknown-vendor "not found".

## Not yet tested (and why)
| Item | Reason |
|---|---|
| Real Gemini extraction / planning / answers / embeddings | No API key available; covered by a fake provider only |
| Tesseract OCR | Not installed on the dev machine |
| Atlas `$vectorSearch` | Requires an Atlas cluster with the vector index |
| Real SMTP delivery, Cloudinary storage | No provider credentials |
| Frontend | Not built yet |
| Extraction accuracy on a 30–50 invoice dataset | Evaluation phase pending (`AI_EVALUATION.md`) |
