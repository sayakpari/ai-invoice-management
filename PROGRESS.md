# Progress — branch `feature/complete-app`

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
- Deployment config: `render.yaml` (backend + AI service, free plan, generated secrets, Cloudinary storage) and
  `frontend/vercel.json` (SPA rewrites, security headers). `docs/DEPLOYMENT.md` gains a Blueprint quick path and the
  correct `VITE_API_BASE_URL` name. **Not deployed or verified.**
- Demo data: `backend/scripts/seedDemo.js` (`npm run seed:demo`), fictional companies only, created through the real
  services; refuses production, non-local databases and cloud storage unless `--allow-remote`; only deletes demo data.
  Tests `backend/tests/seed.test.js` (3).
- README rewritten: features, architecture, setup, demo data, 2-minute demo script, testing, deployment, limitations.

### Final check (2026-12-24)
- Backend 125/125, AI service 104/104, frontend 134/134 tests; lint 0 errors in all three parts; frontend build OK;
  API docs check 52/52 operations; real backend ↔ AI service integration 19/19.
- App run locally (temporary in-memory MongoDB, no Gemini key) and driven in headless Edge: register, upload, review,
  verify, dashboard, both Excel exports, phone width, keyboard, demo data, payments, assistant, settings, isolation:
  **16/16 passed** (details in `docs/TESTING.md`). Two dashboard layout bugs found by screenshot were fixed.

## Pending
- Needs a key: run `uv run python -m evaluation.run_eval --engine gemini` once `GEMINI_API_KEY` is set.
- Known: the frontend bundle is one 526 KB file (161 KB gzipped); Vite warns about size. Splitting by route is possible later.
- Known: "Record payment" lists up to 100 unpaid + 100 part-paid invoices.

## Next
- Needs the owner: Gemini key (then run the evaluation), Cloudinary, MongoDB Atlas, SMTP, push to GitHub (CI), deploy.
