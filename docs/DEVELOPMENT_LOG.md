# Development Log

Status of the AI Invoice Intelligence & Management Platform. Updated at the end of every phase.
Only work that was actually run and verified is marked complete.

## Snapshot — 2026-12-10

| Area | State | Evidence |
|---|---|---|
| Backend API (Node/Express/Mongoose) | Complete for current scope | 100/100 `node:test` tests passing |
| Interrupted-processing recovery | Fixed | 12 regression tests (mutation-checked); real `server.js` startup recovery verified |
| AI service (Python/FastAPI) | Complete (Phase 4, audited) | 96/96 pytest tests passing |
| Backend ↔ AI service integration | Verified without an LLM key | 19/19 real HTTP integration checks (`npm run test:integration`) |
| Vision LLM (Gemini) path | **Code complete, NOT run against the real API** | No `GEMINI_API_KEY` available; tested only with a fake provider |
| Tesseract OCR fallback | **Wiring verified; real OCR NOT run** | Tesseract is **not installed** on the dev machine; 12 tests run everything except the OCR engine (stubbed). Live service returns a clear `NO_EXTRACTOR` error for scans |
| Embeddings / Atlas Vector Search | **Code complete, NOT run against real services** | Needs `GEMINI_API_KEY` and an Atlas cluster; keyword fallback verified |
| Email reminders | Logic verified with a stubbed transport | No SMTP provider configured |
| Frontend (React/Vite) | Milestone 2 done: authentication (milestone 1: shell) | 47/47 Vitest tests; build OK; real-browser auth check 20/20 against the real backend. Milestone 1: | 19/19 Vitest tests; build OK; real-browser check 17/17 (navigation, drawer, keyboard, all health states from the real backend, no console errors) |
| Docs | All 11 required documents written; OpenAPI spec checked against code | `npm run docs:check`: 49/49 operations; 0 broken doc links |
| API docs (Swagger UI) | Served at `/api/docs` | Verified with the real `npm start` path against a temporary MongoDB |
| AI evaluation dataset (30–50 invoices) | Not started | — |
| Deployment (Vercel / Render / Atlas) | Not started | — |

## Phase history

### Phase 0 — Inspection & planning ✅
- Empty project directory; Node 24, npm 11, Git 2.54 present.
- No system Python → Python 3.12 provisioned with `uv`. No local MongoDB, Tesseract or Docker. No API keys configured.
- Architecture decisions recorded in `AI_DESIGN.md` (and, later, `ARCHITECTURE.md`).

### Phases 1–3, 5, 6, parts of 7–9 — Backend ✅ (commit `ea2b607`)
- Auth (JWT + bcrypt, token revocation via `tokenVersion`, password reset, team invites), RBAC (owner / accountant / platform admin), strict business isolation.
- Invoice upload (magic-byte file validation, 10 MB limit), storage abstraction (local / Cloudinary private assets), processing state machine, review/verify/reject, retry, delete.
- Duplicate detection (deterministic + fuzzy), vendor matching, payments (integer paise, atomic over-payment guard), analytics aggregations, hybrid RAG chat orchestration, notifications, idempotent reminder job, retention job, admin endpoints.
- Test runner note: Jest could not connect to MongoDB inside its VM sandbox (driver handshake error); tests use Node's built-in `node:test` with Jest's standalone `expect`.

### Phase 4 — AI service ✅ (commit `64432a5`, audited in the following commit)
Built in `ai-service/`:

| Component | File(s) | Purpose |
|---|---|---|
| Config / security / errors / money | `app/core/*` | Settings from env, shared-secret auth for internal calls, typed errors, Decimal-based rupee→paise conversion |
| Data contract | `app/schemas/invoice.py`, `api.py` | camelCase + integer paise; identical field names to the backend (enforced by contract tests) |
| LLM output schema | `app/schemas/llm_extraction.py` | What the vision model must fill (rupees as printed, nulls for missing) |
| GST validation engine | `app/validation/engine.py`, `gstin.py` | GSTIN checksum, state codes, intra/inter-state treatment, line/total arithmetic; issues tagged arithmetic / compliance / data_quality |
| Extraction | `app/extraction/*` | Gemini vision → else PDF text-layer parser → else Tesseract OCR; normalisation; confidence and uncertain fields |
| Chat planner | `app/rag/planner.py`, `time_ranges.py` | Question → whitelisted query plan (LLM, with deterministic rule fallback) |
| Answer writer | `app/rag/answer.py` | Phrases DB-computed facts; numeric grounding check rejects any amount not in the facts |
| Embeddings | `app/rag/embeddings.py` | Gemini embeddings (768-d, normalised); 503 when unconfigured so the backend uses keyword search |
| HTTP API | `app/api/*`, `main.py` | `/health`, `/v1/extract`, `/v1/validate`, `/v1/embed`, `/v1/chat/plan`, `/v1/chat/answer` |

**Bugs found and fixed during Phase 4 verification**
1. *Heuristic parser missed invoice numbers* — the label `inv` matched inside "TAX INVOICE". Fixed with word-boundary matching and trying every candidate line.
2. *Real uploads failed in the backend* (found only by the real integration run; mocked tests passed) — the AI service reports confidence for dotted paths such as `vendor.gstin`, and Mongoose `Map` keys cannot contain dots. `extraction.fieldConfidence` is now stored as an array of `{field, confidence}`; backend test fixtures now use dotted keys as a regression guard.
3. *Answer step on empty results* — the LLM is no longer called when the database found nothing; the exact "not found" note is returned, so the model cannot fill the gap with a guess.

### Phase 4 completion audit ✅ (2026-12-10)
| Check | Result |
|---|---|
| Backend tests | 88 / 88 passed |
| AI-service tests | 96 / 96 passed (84 from Phase 4 + 12 new OCR-fallback tests) |
| Real backend ↔ ai-service integration | 19 / 19 checks passed |
| Live scanned-PDF request (no OCR, no LLM) | `HTTP 422 NO_EXTRACTOR` with an actionable message — as designed |
| Tesseract | Not installed (PATH, Program Files and winget checked). Real OCR untested; documented in TESTING.md |
| Git working tree before audit | Clean at `64432a5` — no stray changes |
| Secrets scan of committed files | No API keys, `.env` files, credentials or temp files tracked; only `.env.example` templates with empty values |
| Test credentials in repo | Only obviously fake values inside test code and the integration script (e.g. `test-key`, `test-internal-key`, `test-secret-that-is-long-enough…`, passwords such as `Secur3pass`), used only against in-memory databases; the real integration run used a random key kept outside the repo |

Audit changes: added `ai-service/tests/test_ocr.py`; documented OCR status, PowerShell integration commands and
documentation coverage; no application code changed.

**Assessment:** the backend + AI-service contract is stable and verified end-to-end, so frontend work can
start against it. Real-provider paths (Gemini, Tesseract, Atlas vectors, SMTP, Cloudinary) remain unverified
until the owner supplies credentials / installs Tesseract — the frontend must surface their "not configured"
states (e.g. failed scans, keyword-search notice) rather than assume they work.

### Documentation phase ✅ (2026-12-10)
Written from the code (routes, zod validators, serializers, models, middleware, env config), not from memory.

| Check | Result |
|---|---|
| OpenAPI spec vs. Express routes (`npm run docs:check`, new) | 49 documented operations = 49 registered routes; 269 `$ref`s resolve; checker verified to fail when a path is renamed |
| OpenAPI YAML syntax | The checker caught one real error (unquoted description containing `: `) — fixed |
| Official OpenAPI validator | **Not run** — `openapi-spec-validator` would have to be downloaded and that download was blocked in this environment; the custom checker covers structure, refs and route parity but not every OpenAPI schema rule |
| Swagger UI | Real `npm start` (server.js) against a temporary MongoDB: `/health` ok, `/api/docs` 200, `/api/openapi.json` served, registration 201 |
| Relative links across README + 10 docs | 0 broken |
| Backend tests after the changes | 88 / 88 |
| AI-service tests | 96 / 96 |

Small non-functional code changes made while documenting:
- `backend/package.json`: removed the `seed:demo` script (it pointed to `scripts/seedDemo.js`, which never existed); added `docs:check`.
- `backend/scripts/check-openapi.js`: new spec/route consistency checker.
- `backend/src/middleware/security.js`: corrected a comment that claimed Mongoose `sanitizeFilter` was enabled (it is intentionally not; see `config/db.js`).
- Creating `docs/openapi.yaml` activates the existing Swagger UI mount in `src/app.js` (no code change).

Gap found and documented (not fixed — application behaviour unchanged): background extraction runs in-process, so a
server restart mid-extraction leaves the invoice in `processing`, a status `reprocess` does not accept *(fixed in the next milestone)*
(`ARCHITECTURE.md` §5). Candidate fix for a later phase: a startup sweep resetting stale `processing` invoices to `failed`.

### Fix: recovery of interrupted invoice processing ✅ (2026-12-10)
**Root cause.** Processing runs as an in-process background promise; only that promise moves an invoice out of
`processing`. A restart/crash mid-job left the invoice stuck, and every exit (`reprocess`, `PUT`, `reject`, `DELETE`)
refused the `processing` status — the invoice could not even be deleted.

**Fix (no new infrastructure).**
- `PROCESSING_STALE_MS` (default 15 min; startup refuses values below `2 × AI_SERVICE_TIMEOUT_MS + 60 s`): a job is
  abandoned only when `extraction.startedAt` is older than this — never by status alone, so live jobs on another
  instance during a deploy are left alone.
- `invoiceService.recoverStaleProcessing`: atomically marks abandoned `processing` (and never-started `uploaded`) invoices
  `failed` with an explanation and one notification; runs at server start, every 10 minutes (scheduler) and in
  `POST /admin/jobs/run`. Never calls the AI automatically.
- `reprocess` accepts stale `processing` invoices; fresh ones get `409`. The atomic claim also accepts stale jobs.
- Fencing: each claim bumps `extraction.attempts` and `__v`; late results from abandoned workers fail the version check,
  and late failures only apply to the same attempt — so a "zombie" can never overwrite or fail a newer attempt.

| Verification | Result |
|---|---|
| New regression tests written first, run against the old code | 10 / 10 failed (e.g. reprocess of a stuck invoice → 400) |
| Same tests after the fix (+2 added during mutation testing and diff review) | 12 / 12 passed |
| Mutation: remove the claim's version bump | "direct retry … fences out the zombie" fails → the bump is required (this test was added because the first suite did not catch it) |
| Mutation: make the failure write unconditional | "late FAILURE from a zombie" fails |
| Diff review found: `reprocess` treated a `processing` invoice without a start time as abandoned but the claim did not (retry would return 202 and do nothing) | Both now share one rule; new test fails on the inconsistent version |
| Full backend suite | 100 / 100 (88 existing + 12 new; no existing test changed) |
| Real `server.js` start with a pre-seeded stuck invoice | Stale `processing` → `failed` + 1 notification; fresh `processing` and old `verified` untouched |
| Config guard | `PROCESSING_STALE_MS=60000` → startup refused (exit 1) |
| Real backend ↔ AI-service integration | 19 / 19 |
| OpenAPI vs. routes | 49 / 49 |

**Remaining limitations.** Detection takes up to `PROCESSING_STALE_MS` (plus up to 10 min until the next sweep, unless the
user retries or the server restarts); recovered invoices are not retried automatically; with the scheduler disabled,
recovery happens only at startup or on user retry.

### Frontend milestone 1 — application shell ✅ (2026-12-10)
Stack as installed: React 19.3, Vite 8.4, Tailwind CSS 4.3 (`@tailwindcss/vite`), React Router 8.5, Axios 1.22, lucide-react;
tests with Vitest 5.1 + React Testing Library 16 + jsdom. `npm audit`: 0 vulnerabilities. Recharts will be added with the dashboard.

Notes on versions: React Router 8 removed the `react-router-dom` package (everything imports from `react-router`,
`RouterProvider` from `react-router/dom`) and requires Node ≥ 22.22 — README prerequisites updated. Tailwind 4 is configured in CSS (`@theme`), not `tailwind.config.js`.

Built: layout (sidebar ≥ 1024 px, slide-over menu below), top bar with section name and a live backend-status badge
(real `GET /health`, re-checks every 60 s or on click), routing for all seven sections, honest "not built yet" pages that show
no sample data, 404 and crash pages, Axios client with uniform error handling, design tokens.
Not built yet (deliberately): login/registration, auth state, any feature page.

| Check | Result |
|---|---|
| `npm test` (frontend) | 13 / 13 (19 / 19 after the completion pass below) |
| `npm run build` | OK (JS 391 kB / 127 kB gzip, CSS 18 kB) |
| Generated CSS contains the custom utilities | yes |
| Real backend through Vite proxy | `/health` → `{"status":"ok","db":"connected"}`; `/api/auth/me` → 401 JSON from the backend |
| Visual check (headless Edge) | Desktop 1366 px and true 390 px viewport render as intended (a first 390 px screenshot looked clipped; that was the headless minimum window width — confirmed with an iframe) |
| Backend / AI service / integration re-run first (Part A) | 100/100 · 96/96 · 19/19 · docs:check 49/49 · links 0 broken · startup recovery and 3 scheduler jobs verified |

### Frontend milestone 1 — completion pass ✅ (2026-12-10)
- Accessibility fixes found while reviewing: the mobile drawer (announced as a modal dialog) now keeps Tab inside itself,
  returns focus to the menu button when it closes, and stops the page behind from scrolling; `<main>` got `tabIndex=-1`
  so "Skip to content" actually moves keyboard focus.
- 6 new tests (19 total): "checking" health state, skip link, Tab order + Enter through the sidebar, accessible names on all
  buttons, drawer focus trap, focus return + scroll restore. The 3 focus tests fail on the previous code (verified).
- React Router 8.5.4: all 8 APIs used (`createBrowserRouter`, `createMemoryRouter`, `Link`, `NavLink`, `Outlet`, `useLocation`,
  `useRouteError` from `react-router`; `RouterProvider` from `react-router/dom`) confirmed exported by the installed package.
- Real-browser check 17/17 (see TESTING.md), including "Database unavailable" and "Server offline" produced by really
  stopping the database and then the backend.

### Frontend milestone 2 — authentication ✅ (2026-12-10)
Backend inspected first (routes, controller, service, JWT middleware, Zod schemas, User model, tests, OpenAPI). The
existing contract covered everything; **no backend code changed**. Details and flows: [AUTHENTICATION.md](AUTHENTICATION.md).

Built: `tokenStorage` (memory + sessionStorage, never localStorage), Axios request/response interceptors, `api/auth.js`,
`AuthProvider` + `useAuth`, `RequireAuth` / `PublicOnlyRoute` with safe return-to-destination, login and registration
pages (client rules copied from the backend's Zod schemas, backend field errors mapped under fields, loading states,
show/hide password), account area with real user/business/role and Log out, "Checking your session…" and
"We couldn't confirm your session" screens.

Decisions:
- Logout calls the existing `POST /auth/logout` ("log out everywhere") so a copied token stops working; local sign-out
  happens even if that call fails. Trade-off: the user's other sessions end too.
- A 401 ends the session only if the request carried the current token (a wrong password or a slow request from an
  older session must not sign the user out). Found by a mutation test that initially survived; test added.
- Backend unreachable during session restore → user is not treated as signed in and the token is kept for a retry.
- No refresh token (the backend has none): sessions last up to `JWT_EXPIRES_IN` (1 day).

Issues found and fixed during the work: focus on the first invalid field did not happen while inputs were still
disabled (moved into an effect); my browser script raced page reloads and used two wrong selectors (script fixes,
not app bugs — confirmed with screenshots); outage message reworded from "status 502" to plain language.

| Check | Result |
|---|---|
| Frontend tests | 47 / 47 (28 new auth tests; shell tests now run signed in) |
| Backend tests (unchanged code) | 100 / 100 |
| Build | OK (JS 132 kB gzip, CSS 5 kB gzip) |
| Real-browser auth check against the real backend | 20 / 20 in one clean run |

## Documentation coverage (required by the project brief)
| Document | Status |
|---|---|
| `README.md` | ✅ Overview, status table, PowerShell + bash setup, configuration, tests |
| `docs/SRS.md` | ✅ Requirements with Tested / Implemented-untested / Planned status |
| `docs/ARCHITECTURE.md` | ✅ Services, flows, state machine, conventions, known limitations |
| `docs/DATABASE.md` | ✅ 10 collections, fields, indexes, lifecycle, Atlas vector index |
| `docs/API.md` | ✅ Conventions, error codes, permissions per endpoint, workflows, internal AI-service API |
| `docs/openapi.yaml` | ✅ OpenAPI 3.1, 49 operations, checked against routes |
| `docs/SECURITY.md` | ✅ Controls with test status, RBAC matrix, known gaps |
| `docs/DEPLOYMENT.md` | ✅ Plan only — **nothing deployed**; marked unverified |
| `docs/AI_EVALUATION.md` | ✅ Plan only — **no results measured**; states so explicitly |
| `docs/AI_DESIGN.md` | ✅ Current |
| `docs/TESTING.md` | ✅ Current |
| `docs/DEVELOPMENT_LOG.md` | ✅ Current |

## Pending work (in order)
1. **Frontend milestones** — next: dashboard (milestone 3); then invoice list/upload/review (side-by-side document + fields), vendors, payments, AI assistant, notifications, settings, team, admin.
2. **Before or with the frontend** — decide token storage (see `SECURITY.md` §10); run `npm audit` / `pip-audit`.
3. **AI evaluation** — generate 30–50 synthetic invoices (digital, scanned, photographed, blurry, multiple layouts and GST treatments) with ground truth; measure field accuracy, timing, failure rate and cost. Real vision-LLM numbers require a `GEMINI_API_KEY` from the owner.
4. **Phase 10** — frontend tests, full security pass.
5. **Phase 11** — deployment (needs the owner's Vercel, Render, Atlas, Cloudinary and SMTP accounts; free tiers have limits — to be confirmed with the owner before enabling anything paid).
6. Optional: install Tesseract and re-run `test_ocr.py` plus a real scanned-invoice upload to verify OCR quality.

## External keys the owner must supply (none are faked)
| Variable | Where | Needed for |
|---|---|---|
| `GEMINI_API_KEY` | ai-service | Vision extraction, LLM planning/answers, embeddings — https://aistudio.google.com/apikey (check current pricing/quota terms) |
| `MONGODB_URI` | backend | Production database (MongoDB Atlas) |
| `CLOUDINARY_*` | backend | Production document storage (Render disks are ephemeral) |
| `SMTP_*` | backend | Password-reset and reminder emails |
| `INTERNAL_API_KEY` / `AI_SERVICE_KEY` | both | Shared secret between services — generate locally, same value in both |
