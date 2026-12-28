# Project status audit

Date: 2026-12-28. Branch `feature/complete-app`. First audited at commit `93be901`, then updated after the fixes below.

**Decision (2026-12-28): this app is for supplier bills only.** Sales invoices, customers, a product catalogue and PDF
export are out of scope.

## Summary

- **The full app could not be run today.** It needs MongoDB. Windows Smart App Control blocks the MongoDB program
  the project downloads (it is not digitally signed), and there is no other database on this machine.
- So nothing that saves or loads data is marked Done, even where the code looks complete.
- What could run mostly works: AI service, tax checks, reading digital PDFs, frontend tests and build.
- **Fixed since the audit:** impossible dates, GSTIN state codes, HSN/SAC format, the README demo step, and an AI service
  start-up failure caused by blank settings.
- No API keys or `.env` files were found in the repository or its history. Local `.env` files now exist, hold only
  placeholders, and are ignored by Git.

## What was run

| Check | Result |
|---|---|
| Install: backend, frontend, AI service | OK |
| Backend lint | Passed |
| Backend tests | **29 passed, 110 cancelled, 0 failed, out of 139.** The cancelled ones need MongoDB, which could not start (`spawn UNKNOWN`) |
| Backend API docs check | Passed, 52 of 52 routes match |
| AI service lint and tests | Passed, 109 of 109 |
| Frontend lint | 0 errors, 16 warnings |
| Frontend tests | Passed, 146 of 146 (they use a fake backend) |
| Frontend build | OK. Warning: the main file is 529 kB, over the 500 kB advice |
| Start AI service | OK, using the new `ai-service/.env`. No Gemini key, no Tesseract |
| Start backend | **Stops at the database**, as expected: `MONGODB_URI` in `backend/.env` is still a placeholder |
| Demo data and the backend-to-AI integration check | **Not run:** both need MongoDB |
| Reading 5 sample invoices without AI | 85 of 85 fields correct. These are clean, made-up PDFs, so real invoices will score lower |
| Dependency check | Frontend: 0 issues. Backend: 2 moderate, in the development tool `nodemon`. AI service: 1 (`pillow` 13.0.0, CVE-2026-137940) |

**About the MongoDB block:** reinstalling the backend packages for this audit deleted the previously downloaded MongoDB
copy. Windows blocks the fresh one. The project notes record 127 of 127 passing on 24 December, so the old copy may
have worked. The block was not bypassed.

## Features

"Stand-in data" means the real code ran, but with made-up data in place of the database.

| Feature | Status | Evidence (file or test) | What is left |
|---|---|---|---|
| Login and roles | Partly done | Ran: weak password, bad email and unknown fields refused; no token gives 401; accountant blocked from deleting, settings and team (403, stand-in user). `authService.js`, `permissions.js`. Not tested: real sign-up, login, logout, reset | Test with a database. The platform admin has no screens and sees a dashboard error after login |
| Customers | Out of scope | Decision above | Nothing |
| Vendors | Partly done | List, view and edit exist; `POST /api/vendors` gives 404. `vendorService.js`. Not tested with a database | Vendors can only be created by verifying an invoice. No add or delete |
| Product catalogue | Out of scope | Decision above | Nothing |
| Sales invoices | Out of scope | Decision above; also in `docs/SRS.md` | Nothing |
| HSN/SAC format check | Done | Ran live: `ABC!` gives a warning; 4, 6 and 8 digit codes pass. `validation/engine.py`, `test_validation.py` | It checks the format only, not whether the code exists |
| Bill upload | Partly done | Upload only; `POST /api/invoices` gives 404. `UploadPanel.jsx`. Saving not tested | Test with a database. Typing a bill in by hand works only on an uploaded file |
| Invoice edit and delete | Partly done | Edit screen ran in Edge with stand-in data; accountant delete refused (403). Real save and delete not tested | Test with a database |
| GSTIN validation | Done (format only) | Tests: bad format, bad checksum and unknown state codes are refused by the backend and AI service, and unknown codes by the sign-up form. All three use the same list (`gst-state-codes.json`), and a test fails if the copies differ | No check against the government portal |
| CGST/SGST vs IGST | Partly done | Ran live: correct invoices pass; wrong tax type, unequal CGST/SGST, mixed taxes and wrong rate are all flagged. `validation/engine.py` | It checks tax but does not calculate it for the user |
| Totals and rounding | Done (checking only) | Ran live: ₹1 off is a rounding note, ₹2 off is an error. Amounts are kept in whole paise | Nothing |
| Duplicate invoice check | Partly done | Matching rules ran: same number in another format is exact; one digit off is possible. `duplicateService.js`. Database search and the "verify anyway" step not tested | Test with a database. Two bills from one vendor with the same amount a month apart also score as possible duplicates (0.76) |
| AI invoice extraction | Partly done | Ran live: the digital sample PDF was read correctly by rules, not AI. Photos fail with a clear message | Gemini never tested (no key). Scans and photos do not work without Gemini or Tesseract |
| PDF export | Out of scope | Decision above | Nothing. Excel export exists: both files were generated from stand-in data |
| GST reports | Partly done | Excel GST summary generated from stand-in data. `exportService.js`. Real monthly totals not tested | No GSTR-1 or GSTR-3B report, only date reminders. Purchase invoices only |
| Dashboard | Partly done | Frontend tests pass with a fake backend. `DashboardPage.jsx`, `analyticsService.js` | Real figures not tested |
| Input validation and error handling | Partly done | Ran: clear 400, 401, 403 and 404 answers; impossible dates give 400 on invoice list, edit and export, payments and vendor analytics (`backend/tests/validation.test.js`) | Test with a database |
| Tests | Partly done | 109 AI and 146 frontend pass; backend 29 of 139 could run | Get the 110 database tests running |
| README | Partly done | Setup, demo script (step 4 fixed) and test commands are there | Explain the Windows block. `docs/SRS.md` and part of `docs/TESTING.md` still say the frontend is not built |
| Deployment | Not started | Only settings files exist: `render.yaml`, `vercel.json`, `ci.yml` | Nothing is deployed. `ci.yml` runs all three test suites on Linux, but has not been confirmed on GitHub because nothing was pushed |

Also present but not tested with real data: payments, notifications, AI assistant answers. The assistant's question
understanding ran correctly on 4 questions, using rules. Email, Cloudinary and Atlas vector search need accounts.

## Problems fixed (2026-12-28)

1. Impossible dates such as 31 February now give a clear 400 error, "This date does not exist", instead of a 500.
2. The backend refuses GSTINs with state codes that do not exist. The list is the government e-invoice portal's
   (https://einvoice1.gst.gov.in/Others/MasterCodes). It keeps the older code 25 (Daman and Diu). Code 28, which the AI
   service used to accept for old Andhra Pradesh, is not on that list, so it is now refused; Andhra Pradesh is 37.
   A wrong supplier GSTIN on a bill can still be saved, and the GST check then marks it as an error.
3. HSN/SAC codes that are not 4, 6 or 8 digits give a warning.
4. README demo step 4 now says ₹2. The rounding tolerance did not change.
5. Found while creating the `.env` files: the AI service could not start from a copy of its own `.env.example`, because
   two blank price settings were rejected. Blank now means "not set".

## Problems still open

1. **No usable database on this machine.** Blocks the demo and 110 tests.
2. **The platform admin has no usable screen.**
3. From reading the code, not run: a verified invoice can be edited so its totals are wrong, and it stays verified and
   counted. If the AI service is down, an invoice can be verified with no GST check.

## Pending tasks, in order

### Needed for a working demo
1. Put the MongoDB Atlas connection string in `backend/.env`, variable `MONGODB_URI`.
2. Replace the placeholder secrets: `JWT_SECRET` and `AI_SERVICE_KEY` in `backend/.env`, and `INTERNAL_API_KEY` in
   `ai-service/.env` (it must equal `AI_SERVICE_KEY`). The placeholders work only for local development.
3. Load the demo data with `npm run seed:demo -- --allow-remote`, into an empty database.
4. Walk through the README demo and fix whatever fails.
5. Add a Gemini key if the demo must read photos or scans, or show real AI. Check Google's pricing first.

### Important next
6. Push the branch so GitHub Actions runs the 110 database tests on Linux.
7. Decide what happens when a verified invoice is edited to have errors.
8. Update `pillow`, then `nodemon`.
9. Correct the outdated documents.

### Later
10. Add-vendor form and admin screens.
11. GSTR-style reports for purchases, if wanted.
12. Deploy, then test email and file storage.

## Secrets check

- No `.env` file is tracked, and none appears anywhere in the Git history. Only `.env.example` files are there, with the
  secret values left empty.
- `backend/.env`, `ai-service/.env` and `frontend/.env` now exist locally with placeholders only. Git ignores all three
  (checked with `git check-ignore`).
- The full history was searched for Google, OpenAI-style, AWS and GitHub keys, private keys, login tokens, and database
  or Cloudinary addresses containing passwords. The only matches were two made-up `example` database addresses in
  `backend/tests/seed.test.js`.
- Test files contain dummy passwords and one dummy signing key. They are not real secrets.
- A pattern search cannot prove that no secret of an unusual shape exists.
