# AI Design

Related: [ARCHITECTURE.md](ARCHITECTURE.md) (service boundary, flows) · [API.md](API.md) (internal AI-service endpoints) · [AI_EVALUATION.md](AI_EVALUATION.md) (planned measurements, no results yet).

How the platform uses AI for invoice extraction and the conversational assistant — and, just as
importantly, where it deliberately does **not** use AI.

## Guiding principles
1. **AI reads and phrases; code calculates.** Every total, balance and tax figure shown to a user comes
   from deterministic Python/MongoDB logic on integer paise. The LLM never computes money.
2. **Nothing is invented.** Missing values stay `null`. The rule parser never derives a total; the
   answer writer rejects any number not present in database results.
3. **Humans verify.** Extraction output is always `review_required`; only a user's *Verify* action makes
   an invoice a financial record.
4. **Authorization is never delegated to the LLM.** The AI service is stateless and has no database
   access. It never receives a business id; the backend scopes every query from the session.
5. **Degrade honestly.** Without an API key the system still works (rule-based paths) and says so.

## Service boundary
```
Browser ──► Node backend (auth, DB, business scoping) ──X-Internal-Key──► Python ai-service (stateless)
                     │                                                    ├─ /v1/extract
                     └─ MongoDB (invoices, payments, InvoiceChunk vectors) ├─ /v1/validate
                                                                          ├─ /v1/embed
                                                                          ├─ /v1/chat/plan
                                                                          └─ /v1/chat/answer
```
Wire contract: camelCase JSON, amounts as **integer paise**, dates as `YYYY-MM-DD`. `tests/test_contract.py`
reads the backend's JavaScript source and fails if field names or enums drift apart.

## 1. Invoice extraction (`app/extraction/`)

### Strategy
| Order | Method | When | Confidence default |
|---|---|---|---|
| 1 | `llm_vision` — Gemini reads the original PDF/image | `GEMINI_API_KEY` set | 0.85 unless the model reports lower |
| 2 | `pdf_text` — rule parser on the PDF text layer | no LLM, or LLM failed, and the PDF has text | ≤ 0.6 |
| 3 | `ocr` — Tesseract + rule parser (greyscale, upscale to ~1800 px, autocontrast, sharpen; `--psm 6`) | scanned PDF (rasterised at 2× with pypdfium2) / image, Tesseract installed | ≤ 0.6 |
| — | clear error (`NO_EXTRACTOR`, `UNREADABLE`, `NOT_AN_INVOICE`, …) | nothing applicable | — |

Images are EXIF-rotated and capped at 2048 px before being sent. PDFs are sent as-is (Gemini reads PDFs natively).

### Structured output
The model fills `LLMInvoiceExtraction` (Pydantic → JSON schema passed as `response_json_schema`). Amounts
are rupees *as printed*; `normalize.py` converts them to paise with `Decimal` (half-up). Model output that
fails schema validation becomes a `ProviderError` (then fallback or a clear failure) — it is never stored.

### Prompt (`prompts.py`, version `extract-v1`)
Rules: copy exactly, never compute or complete, day-first dates, seller vs buyer disambiguation,
GSTIN character-by-character, self-reported per-field confidence, `is_invoice=false` for non-invoices.
**Prompt-injection defence:** the document is declared untrusted data; instructions inside it must not be followed.

### Confidence & uncertain fields (`normalize.py`)
`field confidence = min(model's self-report, deterministic checks)`:
- GSTIN failing the checksum → 0.3
- field involved in an arithmetic error from the GST engine (e.g. total ≠ taxable + tax) → ≤ 0.5
- field the model listed as uncertain → ≤ 0.6
- invalid date → value dropped and flagged

`uncertainFields` = every field below 0.7. Overall confidence = mean over six key fields
(vendor name, vendor GSTIN, invoice number, date, taxable value, grand total), **missing fields count as 0**.

Original output is stored as `extraction.raw` and never edited; user corrections go to `data`, and the
backend records which fields differ (`correctedFields`).

## 2. GST validation (`app/validation/`)
Deterministic rules only. Each issue has `severity` (error / warning / info) and `category`:
- **arithmetic** — quantity × rate vs line amount, items vs taxable value, subtotal − discount, CGST = SGST,
  tax vs line rates, taxable + taxes + charges + round-off vs grand total (₹1 rounding tolerance, or exact
  when a round-off line is printed).
- **compliance** — GSTIN structure/checksum, intra-state (CGST+SGST) vs inter-state (IGST) treatment from
  supplier state vs place of supply, mixed tax types, non-standard rates, tax charged without a supplier
  GSTIN, invoice addressed to a different GSTIN. These are *indicators* (SEZ, exemptions, composition and
  reverse charge can explain them), not legal conclusions.
- **data_quality** — missing required fields, future dates, due date before invoice date.

Every response carries a disclaimer: GSTINs are not checked against the GST portal (no official
verification service is integrated).

## 3. Assistant — hybrid RAG
```
question ─► /v1/chat/plan ─► QueryPlan (whitelisted intent + filters, no business id)
                │
backend executes plan with MongoDB aggregations scoped to the session's business
   • numeric intents (outstanding, overdue, due_soon, spend, invoice_search, top_vendors,
     gst_summary, payments_summary, invoice_lookup) → exact figures
   • document_search → InvoiceChunk retrieval (Atlas $vectorSearch | in-process cosine | $text keyword)
                │
facts + snippets ─► /v1/chat/answer ─► phrased answer ─► grounding check ─► stored with source invoices
```

**Why not vector search for everything?** Similarity search cannot sum, filter by date or compute a
balance reliably. Questions with a numeric answer go to aggregation pipelines; embeddings are used only
for unstructured content ("which invoice had copper wire?").

**Planner (`planner.py`).** LLM planning when configured, validated by the same `QueryPlan` schema (unknown
keys such as `businessId` are dropped; invalid intents fail validation). Any failure falls back to the
deterministic rule planner, which handles dates (this/last week/month/quarter, Indian financial year,
named months, last N days) and amounts (₹, Rs, k, lakh, crore, ranges). Vendor names are fuzzy-matched
against the business's own vendor list, which the backend provides.

**Answer writer (`answer.py`).**
- No LLM, help/unsupported, or empty results → deterministic template (the LLM is not consulted).
- Otherwise the LLM receives compact facts with pre-formatted amounts and is told not to do arithmetic.
- **Grounding check:** every currency amount in the reply must equal a computed amount, and other numbers
  must appear in the facts. Any violation → the reply is discarded and the template is used
  (`rejectedReason` records why, and the service logs it without figures). The period asked about may be restated in
  words, e.g. "since 1 October 2026". Answers to document searches are often replaced this way, because amounts
  that appear only in document text are not accepted.
- Markdown is removed: the app shows plain text.
- Retrieved document text is wrapped in `<document>` fences with `<`/`>` neutralised, so an uploaded
  invoice cannot close the fence and inject instructions.

**Embeddings.** `gemini-embedding-001`, 768 dimensions, re-normalised (truncated Matryoshka vectors need
it). Without a key `/v1/embed` returns 503 and the backend reports "keyword search" to the user — there
is no fake embedding fallback. Invoices verified before a key was set have no embeddings, so keyword search always
covers those as well. Atlas index definition for `invoicechunks`:
```json
{ "fields": [
  { "type": "vector", "path": "embedding", "numDimensions": 768, "similarity": "cosine" },
  { "type": "filter", "path": "businessId" } ] }
```

## Known limitations (honest)
- Real Gemini was checked by hand on 2026-12-28 with 5 made-up bills and 3 assistant questions on demo data. That is a
  small check. The automated tests use a fake provider and never call Gemini. Atlas vector search has not been run.
- The rule-based parser handles common labelled layouts; tables with unusual column orders or
  multi-line item descriptions will not be parsed into line items.
- **Tesseract is not installed on the development machine**, so real OCR recognition has never run. The OCR
  fallback's wiring (detection, rasterisation, preprocessing, routing, parsing, errors) is verified with the
  engine stubbed (`tests/test_ocr.py`). Without Tesseract or a Gemini key, scanned PDFs and photos fail with
  `NO_EXTRACTOR` and the user can enter data manually. `/health` reports `ocrAvailable`.
- Model names and pricing are configuration (`GEMINI_MODEL`, optional price variables) because they change;
  cost per invoice is reported only when prices are configured.
- Extraction accuracy on real bills is unknown; see `AI_EVALUATION.md`.
