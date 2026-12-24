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

## Pending
- Phase 2 Invoices screen · Phase 3 Review screen · Phase 4 GST dashboard + Excel export ·
  Phase 5 remaining placeholders · Phase 6 AI evaluation · Phase 7 launch preparation.

## Next
- Phase 2: invoices list + upload screen.
