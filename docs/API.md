# API Reference

The machine-readable specification is **[openapi.yaml](openapi.yaml)** (OpenAPI 3.1). When the backend runs it is
served as Swagger UI at `http://localhost:5000/api/docs` and as JSON at `/api/openapi.json`.
`npm run docs:check` (in `backend/`) fails if the spec and the real Express routes differ — on 2026-12-28 all 52
operations matched.

This page explains the conventions and workflows; field-level schemas are in the spec.

## Conventions
| Topic | Rule |
|---|---|
| Base URL | `http://localhost:5000/api` (dev) |
| Auth | `Authorization: Bearer <JWT>` on everything except the four public `/auth/*` routes |
| Money | Integer paise in requests and responses (`500000` = ₹5,000.00) |
| Dates | Request dates `YYYY-MM-DD`. Invoice `data.*Date` fields are `YYYY-MM-DD`; summary list dates and timestamps are ISO date-times |
| Validation | Bodies are strict: unknown keys → `400 VALIDATION_ERROR` with `details: [{path, message}]` |
| Business scope | Derived from the logged-in user only. Another business's record → `404` (not `403`) |
| Pagination | `?page=1&limit=20` → `{items, pagination: {page, limit, total[, pages]}}` |

### Error format
```json
{ "error": { "code": "OVERPAYMENT", "message": "Payment exceeds the outstanding balance of ₹6,800.00", "details": { "balance": 680000 } } }
```
| HTTP | Codes |
|---|---|
| 400 | `VALIDATION_ERROR`, `BAD_REQUEST`, `UNSUPPORTED_FILE`, `UPLOAD_ERROR`, `MISSING_REQUIRED_FIELDS`, `OVERPAYMENT` |
| 401 | `UNAUTHORIZED` (missing / invalid / expired / revoked token, disabled account) |
| 403 | `FORBIDDEN` (role lacks permission, or business endpoint called by a platform admin) |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT` (stale `version`, unique value), `DUPLICATE_WARNING`, `VALIDATION_WARNING`, `VALIDATION_UNAVAILABLE` |
| 413 | `PAYLOAD_TOO_LARGE` (JSON body > 1 MB) |
| 422 / 502 | Error returned by the AI service (its code is passed through) |
| 429 | `RATE_LIMITED`, `AI_LIMIT_REACHED` |
| 500 | `INTERNAL_ERROR` (no stack trace in production) |
| 503 | `AI_SERVICE_UNAVAILABLE`; `/health` returns 503 when the database is disconnected |

### Rate limits (per IP)
| Scope | Default |
|---|---|
| All `/api` routes | 500 per 15 min (`RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`) |
| `/auth/register`, `/auth/login`, `/auth/forgot-password`, `/auth/reset-password` | 30 per 15 min (`AUTH_RATE_LIMIT_MAX`) |
| `/ai/chat` | 20 per minute |

### AI reading limits (upload + reprocess)
| Scope | Default | Variable |
|---|---|---|
| One user | 10 a minute | `AI_READS_PER_USER_PER_MINUTE` |
| One business | 50 a day | `AI_READS_PER_BUSINESS_PER_DAY` |
| Whole app | 200 a day | `AI_READS_PER_DAY_TOTAL` |
| All demo accounts together | 5 a day | `AI_READS_DEMO_PER_DAY` |

Over a limit, an upload is still stored (201, `status: failed`, reason in `processingError`) and can be entered by hand;
a reprocess answers 429 `AI_LIMIT_REACHED`. Days follow Indian time; 0 turns AI reading off.
For demo accounts (`@demo.invalid`) an upload over a limit is refused with 429 and not stored, and assistant questions are limited to 40 a day
(`AI_CHATS_DEMO_PER_DAY`). Changing their password, profile, business or team answers 403 `DEMO_ACCOUNT`.

## Endpoints and permissions
Permission names come from `backend/src/middleware/permissions.js` (full matrix in `SECURITY.md`).
O = owner, A = accountant, P = platform admin.

| Method | Path | Permission | Roles |
|---|---|---|---|
| POST | /auth/register · /auth/login · /auth/forgot-password · /auth/reset-password | public | — |
| GET | /auth/me | authenticated | O A P |
| POST | /auth/logout · /auth/change-password | authenticated | O A P |
| PUT | /auth/profile | authenticated | O A P |
| DELETE | /auth/account | authenticated (owners refused) | A |
| GET | /business/profile | business:read | O A |
| PUT | /business/profile | business:update | O |
| DELETE | /business | business:delete | O |
| GET | /business/activity | activity:read | O |
| GET | /business/team | team:read | O A |
| POST · PATCH · DELETE | /business/team, /business/team/{id} | team:manage | O |
| POST | /invoices/upload | invoice:upload | O A |
| GET | /invoices · /invoices/{id} · /invoices/{id}/document | invoice:read | O A |
| PUT | /invoices/{id} | invoice:edit | O A |
| POST | /invoices/{id}/verify | invoice:verify | O A |
| POST | /invoices/{id}/reject | invoice:reject | O A |
| POST | /invoices/{id}/reprocess | invoice:upload (also for abandoned `processing` jobs) | O A |
| DELETE | /invoices/{id} | invoice:delete | O |
| GET | /vendors · /vendors/{id} | vendor:read | O A |
| PUT | /vendors/{id} | vendor:update | O A |
| GET | /payments · /payments/{id} | payment:read | O A |
| POST | /payments | payment:create | O A |
| DELETE | /payments/{id} | payment:delete | O |
| GET | /analytics/overview · /analytics/monthly · /analytics/vendors | analytics:read | O A |
| POST | /ai/chat | ai:chat | O A |
| GET · DELETE | /ai/conversations, /ai/conversations/{id} | ai:chat (own conversations only) | O A |
| GET · PUT | /notifications, /notifications/read-all, /notifications/{id}/read | notification:read | O A |
| GET · PATCH · POST | /admin/users, /admin/users/{id}, /admin/failures, /admin/activity, /admin/health, /admin/jobs/run | admin:* | P |

Outside `/api`: `GET /health` → `{status, db}` (no auth).

## Workflows

### 1. Register and authenticate
```http
POST /api/auth/register
{"name":"Asha Rao","email":"asha@example.com","password":"Secur3pass","businessName":"Rao Hardware","gstin":"27AAACS1234A1Z2"}
→ 201 {"token":"<JWT>","user":{...,"role":"owner"},"business":{"id":"...","name":"Rao Hardware","gstin":"27AAACS1234A1Z2"}}
```
Passwords: 8–128 characters with a letter and a digit. GSTINs are checked for format, **state code and checksum**.
`POST /auth/logout` revokes *all* of the user's tokens ("log out everywhere").

### 2. Upload → review → verify
```http
POST /api/invoices/upload            (multipart, field "file": PDF/JPG/PNG ≤ 10 MB)
→ 201 {"id":"...","status":"uploaded" | "processing", ...}

GET /api/invoices/{id}               (poll until status is review_required or failed)
→ {"status":"review_required","version":0,
   "data":{"invoiceNumber":"ST/2026/001","grandTotal":1180000,...},
   "extraction":{"method":"pdf_text","confidence":0.6,"fieldConfidence":{"vendor.gstin":0.6,...},"uncertainFields":[...],"raw":{...}},
   "validation":{"status":"passed","issues":[]},
   "duplicate":{"status":"none","candidates":[]}, ...}

PUT /api/invoices/{id}  {"data":{"grandTotal":1180000,"vendor":{"name":"Sharma Traders"}},"version":0}
→ 200 detail with re-run validation; "correctedFields" lists edited fields; extraction.raw unchanged

POST /api/invoices/{id}/verify  {"version":1}
→ 200 detail with status "verified"
→ 409 DUPLICATE_WARNING / VALIDATION_WARNING / VALIDATION_UNAVAILABLE
      → resend with "acknowledgeDuplicate" / "acknowledgeValidation" / "acknowledgeUnavailable": true
→ 400 MISSING_REQUIRED_FIELDS (vendor.name, invoiceNumber, invoiceDate, grandTotal > 0)
```
A GST check that could not run earlier runs again during verify, waiting up to 90 s for a sleeping AI service.
`PUT` on a **verified** invoice answers the same two GST warnings when the edit causes new GST errors or cannot be
checked; nothing is saved until it is confirmed, and the confirmation is written to the activity log.

If extraction **failed** (e.g. a scanned invoice with neither Gemini nor Tesseract available), the user can
`POST /reprocess` later or enter the data with `PUT` — the invoice then moves to `review_required` with method `manual`.

**Interrupted processing.** If the server stops while an invoice is being processed, the job is treated as
*abandoned* once it started more than `PROCESSING_STALE_MS` ago (default 15 minutes). From then on:
- `POST /reprocess` accepts it (before that it returns `409 CONFLICT` "still being processed");
- the recovery job (at server start, every 10 minutes, and in `POST /admin/jobs/run`) marks it `failed` with
  `extraction.error` "Processing was interrupted…" and a `processing_failed` notification, so it can also be
  edited manually, rejected or deleted. Invoices stuck in `uploaded` for that long are recovered the same way.
- Recovery never calls the AI service by itself; retrying stays a user decision.

### 3. Payments
```http
POST /api/payments {"invoiceId":"...","amount":500000,"method":"upi","paidOn":"2026-12-01"}
→ 201 {"payment":{...},"invoice":{"amountPaid":500000,"balance":680000,"paymentStatus":"partially_paid"}}
```
Only verified invoices accept payments; amounts above the balance fail with `OVERPAYMENT` even under concurrency.

### 4. Assistant
```http
POST /api/ai/chat {"message":"How much do I owe Sharma Traders?"}
→ 200 {"conversation":{"id":"...","title":"..."},
       "userMessage":{...},
       "assistantMessage":{"content":"Outstanding with Sharma Traders: ...₹6,800.00...","intent":"outstanding",
          "data":{...facts from MongoDB...},"sources":[{"invoiceNumber":"ST/2026/001",...}],
          "meta":{"planner":"rules","answerMode":"template","grounded":true}}}
```
Send `conversationId` to continue a thread. `meta.planner`/`meta.answerMode` show whether an LLM was used.

## Internal AI-service API (not exposed to browsers)
Base `AI_SERVICE_URL` (default `http://localhost:8000`). All `/v1/*` routes require header `X-Internal-Key`
(equal to `INTERNAL_API_KEY`; compared in constant time). Errors: `{"detail":{"code","message"}}`.
Interactive docs at `/docs` in development only (disabled when `ENVIRONMENT=production`).

| Method | Path | Request | Response |
|---|---|---|---|
| GET | /health (public) | — | `{status, llmConfigured, model, ocrAvailable}` |
| POST | /v1/extract | multipart `file` (≤ `MAX_FILE_MB`; only the first `MAX_PDF_PAGES` pages are read, with a warning) | `{invoice, method, model, confidence, fieldConfidence, uncertainFields, warnings, documentText, durationMs, usage}` |
| POST | /v1/validate | `{invoice, context:{businessGstin, today}}` | `{status, issues[], transactionType, disclaimer}` |
| POST | /v1/embed | `{texts[1..100], taskType: RETRIEVAL_DOCUMENT \| RETRIEVAL_QUERY}` | `{model, dimensions, vectors}`; **503** without `GEMINI_API_KEY` |
| POST | /v1/chat/plan | `{question, today, vendors[], history[]}` | `{plan, planner: llm \| rules}`; plan keys: intent, vendorName, dateFrom, dateTo, minAmount, maxAmount (paise), invoiceNumber, metric, days, limit, searchQuery |
| POST | /v1/chat/answer | `{question, today, plan, facts, snippets[], history[]}` | `{answer, mode: llm \| template, grounded, rejectedReason?}` |

Extraction error codes: `NO_EXTRACTOR`, `UNREADABLE`, `NO_FIELDS_FOUND`, `NOT_AN_INVOICE`, `UNSUPPORTED_FILE`,
`CORRUPT_PDF`, `CORRUPT_IMAGE`, `ENCRYPTED_PDF`, `EMPTY_PDF`, `EMPTY_FILE`, `FILE_TOO_LARGE` (413); `INVALID_REQUEST` (422)
for malformed bodies; provider failures 502 / 503.
