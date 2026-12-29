# Testing

Test counts are from 2026-12-28; older checks show their own date. For what was run most recently see
[STATUS.md](../STATUS.md).

On a computer where Windows Smart App Control blocks the temporary MongoDB, the backend tests that need a database cannot
run. They run on GitHub Actions. Without a database: `node --test tests/db.test.js tests/config.test.js
tests/unit.test.js tests/validation.test.js tests/aiClient.test.js`. Never run the suite against a real database.

## How to run

| Suite | Command | Needs |
|---|---|---|
| Backend | `cd backend && npm test` | Node 20+ (downloads a MongoDB binary on first run via mongodb-memory-server) |
| AI service | `cd ai-service && uv run python -m pytest -q` | uv (Python 3.12). On Windows use `python -m pytest`; the `pytest.exe` shim may be blocked by Application Control |
| Integration (real HTTP, no mocks) | see below | both services running; any random key `<k>` used on both sides |
| OpenAPI vs. routes | `cd backend && npm run docs:check` | nothing (offline) |
| Frontend | `cd frontend && npm test` (Vitest, jsdom) · `npm run build` | Node 22.22+ |

### Integration commands
Bash / Git Bash:
```bash
# terminal 1
cd ai-service && INTERNAL_API_KEY=<k> uv run python -m uvicorn main:app --port 8000
# terminal 2
cd backend && AI_SERVICE_KEY=<k> npm run test:integration
```
PowerShell:
```powershell
# terminal 1
cd ai-service; $env:INTERNAL_API_KEY='<k>'; uv run python -m uvicorn main:app --port 8000
# terminal 2
cd backend; $env:AI_SERVICE_KEY='<k>'; npm run test:integration
```

## Results

| Suite | Result |
|---|---|
| Backend (`node:test`) | 185 tests: 49 need no database, 136 do; ESLint 0 errors |
| AI service (pytest) | **135 / 135 passed**; none can call Gemini; ruff: all checks passed |
| Integration (backend ↔ ai-service, no LLM key) | **19 / 19 checks passed** (2026-12-24) |
| Frontend (Vitest + React Testing Library) | **158 / 158 passed**; production build OK; ESLint 0 errors, 15 warnings |
| OpenAPI consistency (`docs:check`) | **52 / 52 operations match**, 287 `$ref`s resolved |
| Real-browser end-to-end (2026-12-24, production build) | **18 / 18 checks passed**, see below |

**Real-browser end-to-end check (2026-12-24, 18 / 18).** Real AI service (no Gemini key), real backend, temporary
in-memory MongoDB, the production frontend build served with fallback to `index.html` (as `vercel.json` does), headless Microsoft Edge driven through the DevTools protocol (real mouse clicks
and typing). Checked: register a business; upload `backend/tests/fixtures/sample-invoice.pdf` and the AI service
reads it (rule-based) to *Needs review*; review screen shows the PDF beside the fields; edit, then **Save and verify**;
dashboard shows ₹ amounts and GST by month; **GST summary** and **invoice list** Excel files download and contain the
expected sheets; no sideways scrolling at 390 px on dashboard, invoices, review, payments, settings and assistant;
Tab reaches the navigation and Enter follows the link; pressing reload on 8 screens (including an invoice) reloads
them, still signed in, never a 404; with a proxy that holds requests for 9 s like a sleeping free-tier host, the
"The server is waking up…" banner appears after about 4 s and the page then loads by itself; sign in as the demo owner (`npm run seed:demo`); vendor list and
detail; record a part payment (remaining balance correct); AI assistant answers "Which invoices are overdue?" from the
database; notifications and GST filing settings load; a second business sees only its own 2 invoices and gets
"Invoice not found" for the first business's invoice URL; no unexpected browser console errors.
Two dashboard layout bugs found by screenshot were fixed (chart legend overlapping the top axis label; filing
reminder card squeezing its text).
**Not verified:** OCR, Cloudinary, SMTP, Atlas Vector Search, any deployment.
Gemini (bills and the assistant) and GitHub Actions were verified on 2026-12-28: see [STATUS.md](../STATUS.md).

## What is covered

### Backend (`backend/tests/`)
- `auth.test.js` — registration validation, duplicate email, hashing, login without account enumeration, token revocation on logout, forged tokens, reset flow (single-use token), password change.
- `isolation.test.js` — cross-business read/edit/verify/reject/reprocess/download/delete/pay attempts all return 404; lists and analytics contain only own data; client-supplied `businessId` ignored or rejected; operator-injection payloads; conversation isolation; RBAC (accountant limits, deactivation kills sessions, last owner protected, admin vs business separation, admin sees metadata only).
- `invoices.test.js` — upload validation (types, spoofed content, size), extraction → review → verify, raw vs corrected data, optimistic concurrency, required fields, validation acknowledgement, vendor linking, AI failure + retry, AI unreachable, manual entry, reject, delete (document removed), search, filters, sorting, pagination.
- `payments.test.js` — partial/full payments, over-payment rejection, **10 concurrent payments cannot over-pay**, integer-paise validation, verified-only, payment deletion restores balance, history filters, dashboard totals reconcile.
- `duplicates.test.js` — exact / identical-file / fuzzy scoring, workflow acknowledgement, never auto-deleted, no cross-business matching.
- `reminders.test.js` — reminder stages, idempotency under re-runs and concurrent runs, paid invoices skipped, consent gating, retry with backoff, "skipped" when SMTP is not configured, notification API.
- `chat.test.js` — exact DB figures, business-scoped facts passed to the answer step, unknown vendor, malicious plan fields stripped, keyword retrieval scoped by business, conversation history, template fallback, RAG chunking and local cosine retrieval.
- `recovery.test.js` (12) — interrupted processing: stale `processing` retryable (with or without a start time), fresh one 409 with no AI call, recovery marks only stale `processing`/`uploaded` invoices failed and notifies the right business, cross-business retry 404, idempotent re-runs, verified/rejected/review/failed invoices untouched however old, concurrent retries run one extraction, late results and late failures from abandoned workers discarded (with and without a recovery run in between), stuck invoice deletable after recovery, scheduler includes recovery. Each fence was mutation-tested: removing it makes a test fail.
- `aiClient.test.js` (7, no database) — waits for a sleeping AI service, gives up in time, never repeats a document read.
- `demo.test.js` (11) — shared demo accounts: blocked changes, daily limits, sign-out, separate owner password, seeding touches only demo data.
- `aiLimits.test.js` (8) — AI reading limits: each scope, manual entry afterwards, 20 parallel requests, renewal at midnight IST.
- `gstConfirm.test.js` (8) — GST check re-run on verify, confirmation when it cannot run, confirmation and log entry for edits that break a verified invoice, payment made during the wait.
- `unit.test.js` — paise parsing/formatting, GSTIN checksum, fuzzy matching, IST dates, data sanitisation, magic bytes, key stripping.

The AI service is mocked in these tests; field-confidence fixtures use the real dotted-key format.

### AI service (`ai-service/tests/`)
- `test_validation.py` (17) — includes the spec example (₹10,000 + ₹900 + ₹900 vs ₹12,000 → ₹200 arithmetic error), rounding tolerance, round-off line, CGST≠SGST, intra/inter-state treatment, mixed tax types, line-item and mixed-rate checks, invalid/mismatched GSTINs, missing fields, nil-tax and unregistered-supplier explanations, discount-after-tax, disclaimer wording.
- `test_extraction.py` (21) — LLM path with exact rupee→paise conversion, image handling, missing fields stay null, uncertainty from the model and from checksum/arithmetic checks, invalid dates dropped, blurry-image low confidence, non-invoice rejection, LLM failure fallback (PDF) vs clear error (image), schema-violating model output, prompt-injection clause, rule parser on a real PDF, scanned PDF without OCR, non-invoice text, corrupt/unsupported files, alternative labels, no invented totals, day-first dates.
- `test_ocr.py` (12) — OCR fallback wiring with the Tesseract engine stubbed (see *OCR status* below): availability detection (PATH and configured binary), real PDF rasterisation with pypdfium2, real image preprocessing and EXIF rotation, scanned PDF → OCR routing, photo (PNG/JPEG) → OCR routing, text layer preferred over OCR, unreadable scans and non-invoice OCR text rejected with clear codes, Tesseract called with the expected language/page-segmentation settings.
- `test_chat.py` (28) — rule planner on all eight example questions from the spec plus lookups/help/off-topic, date and amount parsing, fuzzy vendor matching, LLM plan validation (extra fields dropped, invalid intent → rules), grounded answers accepted, **four kinds of ungrounded answers rejected**, empty results never sent to the LLM, outage fallback, document-fence escaping.
- `test_api.py` (11) — internal-key auth, response shapes, error format, size limit, 422 on malformed input, 503 for embeddings without a provider, production refuses to run without a key.
- `test_contract.py` (7) — reads the backend source and checks field names, intents, plan keys, validation-issue shape/enums, extraction methods and endpoint paths. Verified to fail when a backend intent is renamed.

### Frontend (`frontend/src/**/*.test.*`)
- `App.test.jsx` (15) — sidebar lists every section and marks the current one (`aria-current`), navigation changes page/URL/active item, every section opens its real screen, 404 page with working link, mobile menu (open, focus moves to close button, Escape, backdrop, X, closes after choosing a link), keyboard access (skip link → focusable `<main>`, Tab order through the sidebar + Enter, every button has an accessible name, Tab trapped inside the open drawer, focus returns to the menu button and page scrolling is restored on close), backend status checking / online / database unavailable / offline and click-to-recheck.
  The three focus tests were confirmed to fail against the previous `MobileNav`/`AppLayout` (they catch the missing behaviour).
- `auth/auth.test.jsx` (28, **mocked backend**) — protected routes redirect to /login and return to the requested page
  (incl. query string); public routes redirect signed-in users; safe redirect paths; login success (exact request body,
  no token on the login request, token in memory + sessionStorage, nothing in localStorage, no password stored), wrong
  password, client validation, loading state, 429 and network errors, show/hide password; registration success (only
  contract fields, GSTIN normalised, empty GSTIN omitted), client rules, backend 400 `details` mapped to fields, 409;
  session restore after refresh (loading state, `GET /auth/me` with the Bearer token), expired/revoked token, backend
  unreachable (app not shown, retry, sign out); logout (server revocation call, both copies cleared, works when the
  backend is down); 401 on any authenticated request ends the session; 401 for a request without the current token
  and 403/500 do not; tokenStorage unit tests.
  The backend is replaced by `src/test/fakeBackend.js` plugged in as the Axios adapter, so the real interceptors, token
  storage, provider, guards and pages run. Mutation checks (2026-12-10): removing the "request carried the current
  token" condition, writing to localStorage, or showing the app while the session is unverified each make tests fail.
- `App.test.jsx` now renders the shell as a signed-in user (session restored from sessionStorage).
- `api/client.test.js` (4) — error normalisation of the backend's `{"error":{code,message,details}}` format, non-JSON errors, timeouts vs. network failures; `/api` base URL.

The `/health` call is replaced by a test double in these unit tests. The real wiring is checked in a real browser:

**Real-browser check (2026-12-10, 17 / 17).** Real backend (`src/server.js`, temporary in-memory MongoDB) on :5000, Vite on
:5173, headless Microsoft Edge driven through the Chrome DevTools Protocol (real mouse clicks and key presses). Checked: app opens;
badge "Server online" from the real `/health`; Tailwind styles applied (computed styles: sidebar `flex` and 256 px, brand
colours on the active link, menu button hidden on desktop); all 7 sidebar links navigate and update heading + highlight; 404 page;
skip link moves focus to `<main>`; at 390 px sidebar hidden, menu button shown, no horizontal scroll; drawer opens with focus on
Close, `aria-expanded`, scroll lock, Tab trap, Escape returns focus, link and backdrop close it; **database really stopped** →
backend answers 503 `degraded` → badge "Database unavailable"; **backend really stopped** → "Server offline". Browser console:
only the two expected failed `/health` requests (503, 502) from those deliberate outages — no other errors or warnings.
The driver scripts live outside the repository (session scratchpad); they are not part of `npm test`.

Earlier check (milestone 1, same day):
real backend (temporary MongoDB) on :5000 + Vite on :5173 → `/health` and `/api/auth/me` (401 JSON) answered by the backend
through the proxy; deep link `/invoices` served; screenshots at 1366 px and a true 390 px viewport (headless Edge) showed the
intended desktop and mobile layouts. jsdom does not apply CSS, so the production CSS was checked for the custom utilities
(`w-sidebar`, `h-topbar`, `bg-brand-*`, …).

**Real-browser authentication check (2026-12-10, 20 / 20, REAL backend).** Real backend + temporary in-memory MongoDB,
Vite dev server, headless Edge via the DevTools protocol, synthetic account `demo.owner.<timestamp>@example.com`:
signed-out `/invoices` → `/login`; register link; mismatched confirmation caught client-side; **real backend rejects a
GSTIN with a bad checksum** and the message appears under the field; registration succeeds and lands on the remembered
`/invoices` with "Demo Owner / Demo Traders · Owner"; only `aii.accessToken` in sessionStorage, localStorage empty, no
password stored; refresh keeps the session (real `GET /auth/me`); 7/7 sidebar links; signed-in `/login` → `/`; logout
→ "You have signed out.", storage cleared, **old token rejected by the real backend (401)**, protected page redirects;
wrong password → real "Invalid email or password"; show/hide password; login returns to the remembered `/payments`;
token revoked from "another device" (direct `POST /api/auth/logout`) + refresh → back to login with an explanation;
390 px layout with initials + Log out, no horizontal scroll; backend stopped + refresh → "We couldn't confirm your
session" and the app is not shown. Console: only the four deliberate failed requests (400 register, 401 login,
401 me, 502 me). The script is a local helper outside the repository.

### Integration (`backend/scripts/integration-check.js`)
Real Express app + in-memory MongoDB + real ai-service over HTTP, using the synthetic fixture
`backend/tests/fixtures/sample-invoice.pdf`: health, wrong-key rejection, upload → extraction → validation,
₹200 mismatch on edit, verify, partial payment, chat outstanding answer with the exact figure and source,
document search, unknown-vendor "not found".

Also checked by hand against the live service: a scanned (image-only) PDF returns `HTTP 422 NO_EXTRACTOR`
with a message naming the two ways to enable it (GEMINI_API_KEY or Tesseract); the backend stores the invoice
as *failed* and the user can retry or enter the data manually.

## OCR status (Tesseract)
| Question | Answer |
|---|---|
| Is Tesseract installed on the dev machine? | **No** — not on PATH, not in `C:Program FilesTesseract-OCR`, not listed by winget (checked 2026-12-10). `/health` reports `ocrAvailable: false`. |
| What is verified? | Everything except the OCR engine itself: detection, rasterisation, preprocessing, routing, parsing of OCR text, error handling (12 tests, engine stubbed). |
| What is NOT verified? | Real character recognition quality on scanned/photographed invoices. |
| Behaviour today | Scanned PDFs and photos need `GEMINI_API_KEY` or Tesseract; otherwise they fail with a clear, actionable message. Digital PDFs work via the text layer. |
| To enable | Install Tesseract (Windows: UB-Mannheim build; Linux/Render: `apt-get install tesseract-ocr`), put it on PATH or set `TESSERACT_CMD`, restart the AI service, confirm `/health` → `ocrAvailable: true`. |

## Not yet tested (and why)
| Item | Reason |
|---|---|
| Gemini accuracy on real bills | Only 5 made-up bills and 3 assistant questions were checked by hand |
| Real Tesseract OCR recognition | Not installed on the dev machine (wiring verified with a stub — see *OCR status*) |
| Atlas `$vectorSearch` | Requires an Atlas cluster with the vector index |
| Real SMTP delivery, Cloudinary storage | No provider credentials |
| Frontend | Not built yet |
| Extraction accuracy on a 30–50 invoice dataset | Evaluation phase pending (`AI_EVALUATION.md`) |
