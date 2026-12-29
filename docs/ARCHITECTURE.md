# Architecture

Describes the code as it exists on 2026-12-28. All three parts are built and deployed (see DEPLOYMENT.md).

## 1. System overview
```
                         ┌───────────────────────────── Node.js backend (backend/) ─────────────────────────────┐
 Browser (React,  ─JWT─► │ helmet · CORS allowlist · JSON 1 MB · input sanitising · rate limits                  │
 Vite)                   │ routes → validate (zod) → authenticate → requireBusiness → requirePermission          │
                         │ controllers (thin) → services (business logic) → Mongoose models                      │
                         │ jobs: reminders (cron 09:00 IST), email retry (every 30 min), document retention       │
                         └───────┬───────────────────────┬──────────────────────────────┬───────────────────────┘
                                 │                       │                              │ HTTP + X-Internal-Key
                        MongoDB (Atlas in prod)   Storage: local disk |          Python AI service (ai-service/)
                        11 collections            Cloudinary private assets      FastAPI, stateless, no DB access
                                                                                 /v1/extract /v1/validate /v1/embed
                                                                                 /v1/chat/plan /v1/chat/answer
                                                                                        │ (optional)
                                                                                 Google Gemini API · Tesseract
```

### Why two services?
| Concern | Node.js backend | Python AI service |
|---|---|---|
| Owns | Users, businesses, permissions, all data, files, jobs | Nothing persistent |
| Good at | I/O-heavy REST API, MongoDB, auth | PDF/image processing, OCR, Pydantic schemas for LLM output, Decimal arithmetic |
| Sees business ids | Yes — derives them from the session | **Never** — receives only the document or the already-scoped facts |
| Failure impact | Core app down | Uploads fail with a retry option; chat returns 503; the GST check shows "unavailable" and runs again when the invoice is verified |

Keeping the AI service stateless is a security decision: even a successful prompt injection in the AI service
cannot query another business's data, because it holds no credentials and no data.

## 2. Backend layers
| Layer | Location | Responsibility |
|---|---|---|
| Config | `src/config/env.js` | One zod-validated config object; fails fast in production if `MONGODB_URI`, `JWT_SECRET` (≥32 chars) or `AI_SERVICE_KEY` is missing |
| Middleware | `src/middleware/` | `security.js` (strip `$`/`.` keys, rate limiters), `auth.js` (JWT + DB reload of the user), `permissions.js` (RBAC matrix), `validate.js` (zod → `req.valid`), `upload.js` (multer in memory + magic-byte sniffing), `errorHandler.js` (uniform error JSON) |
| Routes | `src/routes/index.js` | The only place routes are declared — 52 operations (see `docs/openapi.yaml`) |
| Controllers | `src/controllers/` | Translate HTTP ↔ service calls; never touch raw input |
| Services | `src/services/` | Business logic; every query includes `businessId` from the session |
| Models | `src/models/` | Mongoose schemas and indexes (see `DATABASE.md`) |
| Jobs | `src/jobs/` | `node-cron` scheduler (Asia/Kolkata): processing recovery (every 10 min), reminders, email retry, retention; all also runnable via `POST /api/admin/jobs/run`. Recovery also runs once at server start |
| Utils | `src/utils/` | Paise formatting, GSTIN checksum, fuzzy matching, IST dates, wire ↔ storage mapping |

## 3. Key flows

### 3.1 Invoice upload and processing
```
POST /api/invoices/upload (multipart "file")
  1. multer (memory, ≤ MAX_UPLOAD_MB) → extension/MIME allowlist → magic-byte sniff must match
  2. aiLimitService.reserve → over a limit: store the file as `failed` with the reason, no AI call (manual entry)
     storage.save → { provider, key }   (file never stored in MongoDB)
  3. Invoice{status: uploaded, document:{sha256,...}} → 201 response immediately
  4. background: atomic claim → status: processing
        → aiClient.extract (multipart to /v1/extract)
        → store extraction.raw (immutable) + data (editable copy), confidence, uncertain fields
        → aiClient.validate (/v1/validate) → validation.status/issues   (failure ⇒ "unavailable")
        → duplicateService.findDuplicates
        → status: review_required        (any error ⇒ status: failed + notification)
  5. client polls GET /api/invoices/:id
```

### 3.2 Invoice state machine
```
uploaded ──► processing ──► review_required ──verify──► verified
                │  ▲            │      ▲
                ▼  └─reprocess──┤      └─ edit of a failed invoice (manual entry)
              failed ◄──────────┘
                ▲
   abandoned processing / never-started upload (older than PROCESSING_STALE_MS) ── recovery job
uploaded / failed / review_required ──reject──► rejected
```
A *stale* `processing` invoice can also be claimed directly by `reprocess` (see 3.5).
Only **verified** invoices count in payments, analytics, reminders, vendor totals and the assistant.
`paymentStatus` (`unpaid`/`partially_paid`/`paid`) is stored; `overdue` is computed at query time
(`dueDate < today IST` and not paid) so it can never be stale.

### 3.3 Payments (concurrency)
One conditional `findOneAndUpdate` with `$expr: amountPaid + amount ≤ grandTotal` and an aggregation-pipeline
update that recomputes `paymentStatus`. Two simultaneous payments cannot over-pay; the loser gets `OVERPAYMENT`.
If inserting the `Payment` document fails afterwards, the increment is compensated. Tested with 10 concurrent requests.

### 3.4 Assistant (hybrid RAG)
```
POST /api/ai/chat {message}
  1. load this user's conversation history and this business's vendor names
  2. /v1/chat/plan  → {intent, filters...}   (LLM or deterministic rules; no business id field exists)
  3. backend re-validates the plan with its own zod schema (unknown keys dropped)
  4. executePlan: MongoDB aggregations filtered by session businessId  → facts (exact paise)
       document_search → ragService: atlas $vectorSearch | local cosine | $text keyword (all pre-filtered by businessId)
  5. /v1/chat/answer → phrased answer; grounding check rejects unknown numbers → template fallback
  6. store user + assistant messages with plan, facts and sources
```
See `AI_DESIGN.md` for the planner, prompts and grounding rules.

### 3.5 Recovery of interrupted processing
**Why it is needed.** Extraction runs as a background promise inside the API process. Only that promise moves an
invoice out of `processing`; if the process dies (restart, crash, deploy), the invoice would stay `processing`
forever — and `reprocess`, `PUT`, `reject` and `DELETE` all refuse that status.

**How abandoned jobs are recognised.** Not by status alone: during a deploy another instance may still be running the
job. A job is abandoned when `extraction.startedAt` is older than `PROCESSING_STALE_MS` (default 15 min). Startup
refuses a value below `2 × AI_SERVICE_TIMEOUT_MS + 60 s`, because a live job makes at most two AI calls (extract,
validate), each bounded by that timeout. `uploaded` invoices older than the threshold are also abandoned — the claim
normally happens immediately after upload.

**What happens to them.**
| Path | Behaviour |
|---|---|
| `recoverStaleProcessing` (startup, every 10 min, admin job run) | Atomically sets `failed` + explanatory `extraction.error` + one `processing_failed` notification for the invoice's own business. Never calls the AI. |
| `POST /invoices/{id}/reprocess` | Accepts a stale `processing` invoice; a fresh one gets `409` |
| Atomic claim in `processInvoice` | `uploaded`/`failed`/`review_required`, or `processing` that is stale → `processing`. One conditional update, so concurrent retries start one job |

**Fencing against late ("zombie") workers.** A job declared abandoned might actually still be alive and finish
later. Every claim increments `extraction.attempts` (the job's ticket) and the document version (`__v`):
- the success write is a version-checked `save()` (`optimisticConcurrency`), so a zombie's result is rejected and discarded;
- the failure write only applies if the invoice is still `processing` **with the same ticket**, so a zombie cannot
  mark a newer attempt `failed` or send a false notification.

Tests: `backend/tests/recovery.test.js` (12), including mutation checks showing each fence is required.

### 3.6 Reminders
Daily at `REMINDER_CRON` (default 09:00 Asia/Kolkata): for verified, unpaid invoices create notifications for
due-in-3-days, due-in-1-day, due-today and overdue (once). A unique `{businessId, dedupeKey}` index makes this
idempotent across re-runs and overlapping runs. Email is queued only if SMTP is configured **and** the business
enabled reminder emails **and** the user opted in; failures retry with exponential backoff, max 3 attempts.

## 4. Cross-cutting conventions
- **Money:** integer paise everywhere (MongoDB, API, AI-service wire format). Python converts printed rupees with
  `Decimal` half-up rounding; JavaScript never does floating-point money arithmetic on stored values.
- **Dates:** calendar dates stored at UTC midnight; "today" is computed in IST (`utils/dates.js`).
- **Errors:** backend `{"error":{code,message,details?}}`; AI service `{"detail":{code,message}}`, mapped by `aiClient.js`
  (unreachable/timeout → 503 `AI_SERVICE_UNAVAILABLE`, AI 5xx → 502, AI 4xx → 422 with the AI service's code).
- **Contract drift protection:** `ai-service/tests/test_contract.py` reads the backend's JavaScript source and fails
  if field names, intents or enums diverge; `npm run docs:check` fails if `openapi.yaml` and Express routes diverge.

## 4a. Frontend structure (React + Vite, `frontend/`)
| Folder | Contents |
|---|---|
| `src/api/` | `client.js`: the Axios instance (`/api` base URL) and `toApiError`, which turns any failure into `{status, code, message, details}`; one module per backend area; `serverWake.js` shows "The server is waking up" and retries safe requests |
| `src/config/navigation.js` | Single list of sections (path, label, icon) used by the sidebar, mobile menu, top-bar title and router |
| `src/layouts/AppLayout.jsx` | Sidebar + top bar + `<Outlet/>` (where the current page renders); owns the mobile-menu state |
| `src/components/layout/` | `Sidebar`, `MobileNav` (drawer, only rendered when open), `NavList` (shared links), `Topbar`, `BackendStatus`, `Brand` |
| `src/components/ui/` | Design-system pieces: `Button` (+ `buttonClasses` for links), `PageHeader`, `EmptyState` |
| `src/auth/` | `tokenStorage` (memory + sessionStorage), `AuthProvider` + `useAuth`, `RequireAuth` / `PublicOnlyRoute`, safe redirects, form rules — see [AUTHENTICATION.md](AUTHENTICATION.md) |
| `src/hooks/` | `useBackendStatus` (polls `/health` every 60 s, cancels stale requests) |
| `src/pages/` | `auth/` (sign in, register, forgot and reset password), `dashboard/`, `invoices/` (list, review), `vendors/`, `payments/`, `assistant/`, `notifications/`, `settings/`, `NotFoundPage`, `RouteErrorPage` |
| `src/routes.jsx`, `src/App.jsx`, `src/main.jsx` | Route table (public: the four `auth/` pages; everything else behind `RequireAuth`), `AuthProvider` around the router, browser entry point |

Development: Vite on :5173 proxies `/api` and `/health` to the backend on :5000, so the browser sees one origin (no CORS).
Production: `VITE_API_BASE_URL` = backend origin. `VITE_*` values are public — no secrets.
Styling: Tailwind CSS v4 configured in `src/index.css` (`@theme` tokens: `brand-*` accent, sidebar/topbar sizes).

## 5. Known architectural limitations
| Limitation | Effect | Possible fix (not implemented) |
|---|---|---|
| Background processing is in-process (fire-and-forget promise) | An interrupted job is detected only after `PROCESSING_STALE_MS` (default 15 min); until then the invoice shows `processing`. Recovery marks it `failed` — it is not retried automatically | Durable job queue, if automatic retry or faster detection is needed |
| Scheduler runs inside the API process | On hosts that sleep idle instances (free tiers) the 09:00 job may not run | External cron calling the job endpoint, or an always-on instance |
| Polling for processing status | Extra requests from the UI | Server-sent events / WebSocket |
| `local` storage driver writes to the server disk | Lost on hosts with ephemeral disks | Use `STORAGE_DRIVER=cloudinary` in production |
| Recovery requires a server start, the scheduler (`ENABLE_SCHEDULER=true`) or a user retry | With the scheduler disabled and no restart, an abandoned invoice stays `processing` until someone retries it (allowed once stale) | Keep the scheduler on |
| Single API instance assumed for the in-memory job lock | Two instances could run jobs concurrently (still safe thanks to dedupe keys, but duplicated work) | Distributed lock |
