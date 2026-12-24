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

## Pending
- Phase 4 GST dashboard + Excel export ·
  Phase 5 remaining placeholders · Phase 6 AI evaluation · Phase 7 launch preparation.

## Next
- Phase 4: GST dashboard, filing reminders and Excel export.
