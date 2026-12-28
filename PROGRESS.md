# Progress — branch `feature/complete-app`

> **This is the build history up to 24 December 2026.** Counts and "Not run" notes below were true on their date. For the
> current state see [STATUS.md](STATUS.md).

Updated after every phase. "Verified" means a test or a command proved it; anything else is marked.

## Done

### Phase 1 — Security and password reset
- Backend refuses to start without a real `JWT_SECRET` (32+ chars, not a placeholder) and `AI_SERVICE_KEY`
  unless `NODE_ENV` is explicitly `development` or `test`. Production also needs `MONGODB_URI` and
  Cloudinary storage. `backend/src/config/env.js` (`loadEnv`), tests `backend/tests/config.test.js`.
- AI service refuses to start without a real `INTERNAL_API_KEY` unless `ENVIRONMENT` is explicitly
  `development` or `test`. `ai-service/app/core/config.py`, `app/api/app.py`, `app/core/security.py`,
  tests in `ai-service/tests/test_api.py`.
- Forgot-password and reset-password screens; the emailed link (`/reset-password?token=…&email=…`, also used
  for team invites) works and the token is removed from the address bar. `frontend/src/pages/auth/`,
  tests `frontend/src/auth/passwordReset.test.jsx`; backend link format pinned in `backend/tests/auth.test.js`.
- Upload: if the invoice record cannot be saved, the stored file is deleted.
  `backend/src/services/invoiceService.js` (`upload`), test in `backend/tests/invoices.test.js`.

### Phase 2 — Invoices screen
- Upload PDFs/photos: drag-and-drop or "Choose files", one file at a time, progress bar and its own error per file,
  type/size pre-check. `frontend/src/components/invoices/UploadPanel.jsx`.
- List with processing status, search, status/payment/date filters (DD/MM/YYYY), sorting and pagination;
  filters live in the URL; refreshes by itself while invoices are being read; table on desktop, cards on mobile;
  loading, empty, no-results and error states. `frontend/src/pages/invoices/InvoicesPage.jsx`.
- Shared: `frontend/src/utils/format.js` (₹, DD/MM/YYYY, exact paise parsing), `hooks/useApiData.js`,
  `components/ui/{DateField,SelectField,Badge,Pagination,LoadState}.jsx`, `api/invoices.js`.
- Tests: `frontend/src/pages/invoices/InvoicesPage.test.jsx` (12).

### Phase 3 — Review screen
- Document (PDF/photo, fetched with the sign-in token) beside the fields; stacked on phones, with "Open in a new tab".
- Edit vendor, GSTIN, invoice number, dates (DD/MM/YYYY), line items (add/remove), taxes and totals; live totals check.
- Warnings: low AI confidence (overall + per field, under 70%), duplicates (links to the other invoice),
  GST/totals errors and warnings shown in a panel AND under the field they concern.
- Save, Verify ("Save and verify" when edited), Reject (optional reason), Delete (owners), Retry for failed reads.
  Duplicate and GST-error warnings must be confirmed. 409 conflicts keep the user's edits.
- Unsaved changes: in-app navigation asks first (useBlocker); closing the tab triggers the browser warning.
- Files: `frontend/src/pages/invoices/InvoiceReviewPage.jsx`, `components/invoices/{reviewForm.js,ReviewWarnings.jsx,DocumentViewer.jsx}`,
  `components/ui/Modal.jsx`. Tests: `InvoiceReviewPage.test.jsx` (15), `reviewForm.test.js` (6), `utils/format.test.js` (3).

### Phase 4 — GST dashboard and export
- Backend: `GET /api/analytics/monthly` now returns CGST, SGST, IGST, cess and taxable value per month
  (`gst` total kept). `backend/src/services/analyticsService.js`.
- GST filing reminders (not filing): configurable per business (`settings.gstFiling`: on/off, days before,
  returns with day of month; defaults GSTR-1 = 11th, GSTR-3B = 20th), `GET /api/analytics/gst-filing`, daily
  in-app reminder (deduplicated, only for businesses with a GSTIN), always labelled "Confirm on the GST portal".
  `services/gstFilingService.js`, `jobs/reminderJob.js`.
- Excel: `GET /api/exports/invoices.xlsx` (same filters as the list) and `GET /api/exports/gst-summary.xlsx`
  (monthly split + invoice-wise sheet). Formula injection blocked in `utils/spreadsheet.js` (text starting with
  = + - @ tab CR gets an apostrophe). Library: write-excel-file (maintained, 2 dependencies).
- Frontend dashboard: tiles (spend, GST this month, outstanding, overdue), review banner, monthly GST stacked chart
  (validated palette, tooltip on hover/focus) + exact table, filing reminders, top vendors, overdue / due-soon
  lists, GST summary Excel button; Invoices screen "Export list to Excel" uses the on-screen filters.
- Tests: `backend/tests/gst.test.js` (13, includes isolation and formula injection),
  `frontend/src/pages/dashboard/DashboardPage.test.jsx` (9). API docs updated (`docs/openapi.yaml`).

### Phase 5 — Remaining placeholders
- Placeholders found: Vendors, Payments, AI Assistant, Notifications, Settings. The backend supports all five,
  so all five were built; none were removed. `PlannedPage.jsx` was deleted and `routes.jsx` now throws if a
  navigation entry has no screen.
- Vendors: list (search, sort, ₹ totals, overdue count) and detail (stats, their invoices, edit contact details).
  `frontend/src/pages/vendors/`.
- Payments: history with method/date filters and total, "Record payment" (invoice picker with balance, ₹ amount
  checked against the balance, DD/MM/YYYY date, method, reference), owner-only delete with confirmation;
  the review screen links verified invoices to it (`/payments?record=<id>`). `frontend/src/pages/payments/`.
- AI Assistant: conversations list, suggestions, answers with exact figures and a table linking to invoices,
  errors keep the question. Numbers come from the database (backend chatService). `frontend/src/pages/assistant/`.
- Notifications: unread marking, mark one / all read, unread filter, links to the invoice and to the GST portal.
  `frontend/src/pages/notifications/`.
- Settings (`#gst-filing` link from the dashboard works): business profile, GST filing reminders (days before,
  returns + due day, reset to defaults), reminder emails + document retention, my account, change password
  (keeps this tab signed in with the new session), team (invite — shows the one-time link when email is not set
  up —, role, deactivate, remove). Accountants see business settings read-only. `frontend/src/pages/settings/`.
- Tests: vendors (6), payments (7), assistant (4), notifications (4), settings (7), review link (1), shell test
  now checks every section opens its real screen (7 cases, replacing the single placeholder test);
  backend isolation test for notifications, team, profile and Excel export (`backend/tests/isolation.test.js`).

### Phase 6 — AI evaluation
- `ai-service/evaluation/run_eval.py` compares extraction output with correct answers and reports accuracy per
  field (17 fields, including taxes, round-off, discount and line items), lists every mismatch, and writes
  `evaluation/results/<engine>.md|json`. 5 clearly fictional sample invoices with answers in `evaluation/samples/`.
- **Gemini: Not run** (no `GEMINI_API_KEY`). `evaluation/results/gemini.md` says so and contains no numbers.
- Rule-based fallback (offline, real run): 85 / 85 fields on these 5 clean digital samples. This does not
  measure Gemini, and real scans and photos will score lower.
- Tests: `ai-service/tests/test_evaluation.py` (6): samples add up and GSTINs are valid, strict matching,
  scoring counts mistakes, "Not run" without a key, and a silent fallback is never counted as a Gemini result.

### Phase 7 — Launch preparation
- Lint in all three parts: ESLint 9 (`frontend/eslint.config.js` with React Hooks rules, `backend/eslint.config.js`)
  and ruff (`ai-service/pyproject.toml`). `npm run lint` / `uv run ruff check .`. All pass with 0 errors; the frontend
  has 16 warnings (deliberate "reset form when data loads" effects and fast-refresh hints), listed by the linter.
  Real fixes made along the way: Modal no longer writes a ref during render, the assistant no longer calls
  `Date.now()` during render, unused lint directives removed.
- GitHub Actions `.github/workflows/ci.yml`: lint, tests and build for backend (plus the API docs check), AI service
  and frontend on every push and pull request. No secrets used. **Not run on GitHub yet** (not pushed).
- Deployment config: `render.yaml` (backend + AI service, free plan, generated secrets, Cloudinary storage required
  in production) and `frontend/vercel.json` (every non-file path goes to `index.html`, so refreshing any page works;
  security headers). `docs/DEPLOYMENT.md` has a Blueprint quick path. **Not deployed: Not verified on Render/Vercel.**
- Sleeping server: slow requests (over 4 s) and host 502/503/504 answers show "The server is waking up…" on every
  screen; GET requests retry for up to 90 s, other requests never retry. `frontend/src/api/serverWake.js`,
  `api/client.js`, `components/ServerWakeBanner.jsx`; tests `frontend/src/api/serverWake.test.jsx` (7).
  One older test (`api/client.test.js`) expected a body-less 502 to say "status 502"; that case now means "waking up",
  so the generic check moved to status 500 and a new check covers 502/503/504.
- Demo data: `backend/scripts/seedDemo.js` (`npm run seed:demo`), fictional companies only, created through the real
  services; refuses production, non-local databases and cloud storage unless `--allow-remote`; only deletes demo data.
  Each demo invoice goes through the real GST validation (AI service `/v1/validate`), like an upload; checked against
  the real AI service: 13 of 13 passed. Tests `backend/tests/seed.test.js` (5).
- README: features, architecture, setup, demo data, 2-minute demo script, testing, deployment, limitations.

### Final check (2026-12-24, latest run)
- Tests: backend 127/127 (after the demo validation fix), AI service 104/104, frontend 142/142. Lint: 0 errors in all three parts (frontend 16
  warnings). Frontend build OK. API docs check 52/52 operations. Backend ↔ AI service integration 19/19.
- Headless Edge against the **production build** (served with fallback to `index.html`, like Vercel), real backend,
  real AI service without a Gemini key, temporary in-memory MongoDB: **18/18 passed** — register, upload, review,
  verify, dashboard, both Excel exports, phone width, keyboard, refresh of 8 screens, sleeping-server banner (via a
  proxy that holds requests 9 s), demo data, vendors, payments, assistant, settings, isolation. Details in
  `docs/TESTING.md`.
- Gemini evaluation: Not run (no key).

## Pending
The Gemini key, MongoDB Atlas and GitHub Actions are done (28 December). What is left is listed in
[STATUS.md](STATUS.md).

## Known limitations
- Frontend ships as one 526 KB file (161 KB gzipped).
- "Record payment" lists up to 100 unpaid + 100 part-paid invoices.

## Next
- Owner decisions above; then a first real deployment and the post-deployment checklist in `docs/DEPLOYMENT.md`.
