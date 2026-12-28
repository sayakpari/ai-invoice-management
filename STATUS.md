# Project status audit

Date: 2026-12-28. Branch `feature/complete-app`. First audited at commit `93be901`, then updated after the fixes below.

**Decision (2026-12-28): this app is for supplier bills only.** Sales invoices, customers, a product catalogue and PDF
export are out of scope.

## Summary

- **The full app now runs on this computer with MongoDB Atlas.** All three parts were started and tested together in
  a real browser (Microsoft Edge), with real data in Atlas.
- Every step of the README demo works, after the fixes listed below.
- One business cannot see or change another business's bills, on screen or by calling the API directly.
- **Every automated test passes on GitHub Actions (Linux)**, including the 110 backend tests that need a database and
  cannot run on this computer. They are never run against Atlas.
- **Gemini reads photos and scans.** On 5 made-up bills uploaded in the browser it read all 246 printed values correctly.
  These were computer-made pictures, so accuracy on real bills is still unknown.
- Not tested: Gemini in the assistant and in search, email, cloud file storage, and any deployment.

## What was run

| Check | Result |
|---|---|
| Install: backend, frontend, AI service | OK |
| Backend lint | Passed |
| Backend tests | **All pass on GitHub Actions** (145 tests; the job fails if any test fails or is cancelled). On this computer 35 run; Windows blocks the temporary database for the other 110 |
| GitHub Actions | First run ever, 28 December: backend, AI service and frontend jobs all passed |
| Backend API docs check | Passed, 52 of 52 routes match |
| AI service lint and tests | Passed, 125 of 125. None of them can call Gemini |
| Frontend lint | 0 errors, 15 warnings |
| Frontend tests | Passed, 148 of 148 (they use a fake backend) |
| Frontend build | OK. Warning: the main file is 529 kB, over the 500 kB advice |
| Start AI service | OK, with a Gemini key. Google's replies name the model `gemini-3.5-flash-lite` |
| AI reading of 5 made-up bills, in Edge | **246 of 246 printed values correct**, and nothing invented for the 27 values that are not on the bills. Per field: `ai-service/evaluation/results/gemini-bills.md` |
| Start backend | OK, connected to Atlas |
| Demo data | OK: loaded into an empty Atlas database, 13 bills, all passed the GST checks |
| README demo, in Edge | All 7 steps work |
| Feature test, in Edge | Two new test businesses, covering every feature marked "Tested in Edge" below. They were deleted afterwards |
| Reading 5 sample invoices without AI | 85 of 85 fields correct. These are clean, made-up PDFs, so real invoices will score lower |
| Dependency check | Frontend: 0 issues. Backend: 2 moderate, in the development tool `nodemon`. AI service: 1 (`pillow` 13.0.0, CVE-2026-137940) |

**About the MongoDB block:** reinstalling the backend packages for this audit deleted the previously downloaded MongoDB
copy. Windows blocks the fresh one. The project notes record 127 of 127 passing on 24 December, so the old copy may
have worked. The block was not bypassed.

## Features

"Tested in Edge" means a real browser, the real backend and AI service, and the Atlas database.

| Feature | Status | Evidence (file or test) | What is left |
|---|---|---|---|
| Login and roles | Done | Tested in Edge: register, login, wrong password, logout, staying signed in after a reload. An accountant has no Delete button and the API refuses (403) | Password reset not tested in the browser. The platform admin has no screens |
| Customers | Out of scope | Decision above | Nothing |
| Vendors | Done (view and edit) | Tested in Edge: created by verifying a bill, not duplicated, edits are kept | No add or delete |
| Product catalogue | Out of scope | Decision above | Nothing |
| Sales invoices | Out of scope | Decision above; also in `docs/SRS.md` | Nothing |
| HSN/SAC format check | Done | Ran live: `ABC!` gives a warning; 4, 6 and 8 digit codes pass. `validation/engine.py`, `test_validation.py` | It checks the format only, not whether the code exists |
| Bill upload | Done for digital PDFs | Tested in Edge: PDF stored, read and shown; wrong file type refused | Photos and scans: see AI invoice extraction |
| Bill edit and delete | Done | Tested in Edge: edits are kept after a reload, unsaved changes are protected, a deleted bill is gone | Nothing |
| GSTIN validation | Done (format only) | Tests: bad format, bad checksum and unknown state codes are refused by the backend and AI service, and unknown codes by the sign-up form. All three use the same list (`gst-state-codes.json`), and a test fails if the copies differ | No check against the government portal |
| CGST/SGST vs IGST | Done (checking only) | Tested in Edge: IGST inside one state, a wrong total, a wrong state code and a wrong HSN code are all shown, and verifying asks first | It checks tax but does not calculate it for the user |
| Totals and rounding | Done (checking only) | Ran live: ₹1 off is a rounding note, ₹2 off is an error. Amounts are kept in whole paise | Nothing |
| Duplicate bill check | Done | Tested in Edge: the same bill uploaded twice gives a warning, and verifying asks first | Two bills from one vendor with the same amount a month apart can also be flagged |
| AI invoice extraction | Done for clean bills | Tested in Edge with Gemini: a clear photo, a tilted photo, a scan, a 12-item bill and a bill with wrong tax, all read correctly; the wrong tax was flagged | Not tried on real camera photos, handwriting, crumpled or faded bills. The AI said 100% confidence every time, so do not rely on that figure |
| PDF export | Out of scope | Decision above | Nothing. Excel export exists: both files were generated from stand-in data |
| GST reports | Done (Excel summary) | Downloaded in Edge and opened: monthly totals match the dashboard | No GSTR-1 or GSTR-3B report, only date reminders |
| Dashboard | Done | Tested in Edge: totals, GST by month, outstanding and overdue, from real data | Nothing |
| Payments | Done | Tested in Edge: part payment, overpayment refused, deleting restores the balance | Nothing |
| Separation between businesses | Done | Tested in Edge, plus 9 direct API attempts (read, document, edit, verify, reject, delete, pay, read vendor, edit vendor): all refused with 404 | Nothing |
| AI Assistant | Partly done | Tested in Edge: "Which invoices are overdue?" gives correct figures and links, using rules | Gemini never tested |
| Input validation and error handling | Done | Tested live: clear 400, 401, 403 and 404 answers; 31 February is refused on screen and by the API | Nothing |
| Tests | Done | All 145 backend, 125 AI service and 148 frontend tests pass on GitHub Actions | Nothing |
| README | Partly done | Setup, demo script (step 4 fixed) and test commands are there | Explain the Windows block. `docs/SRS.md` and part of `docs/TESTING.md` still say the frontend is not built |
| Deployment | Not started | Only settings files exist: `render.yaml`, `vercel.json`, `ci.yml` | Nothing is deployed. Automatic checks run on GitHub and pass |

Also present but not tested with real data: payments, notifications, AI assistant answers. The assistant's question
understanding ran correctly on 4 questions, using rules. Email, Cloudinary and Atlas vector search need accounts.

## Problems fixed (2026-12-28)

1. Impossible dates such as 31 February now give a clear 400 error, "This date does not exist", instead of a 500.
2. The backend refuses GSTINs with state codes that do not exist. The list is the government e-invoice portal's
   (https://einvoice1.gst.gov.in/Others/MasterCodes). It keeps the older code 25 (Daman and Diu). Code 28, which the AI
   service used to accept for old Andhra Pradesh, is not on that list, so it is now refused; Andhra Pradesh is 37.
   A wrong supplier GSTIN on a bill can still be saved, and the GST check then marks it as an error.
3. HSN/SAC codes that are not 4, 6 or 8 digits give a warning.
4. README demo step 4 now uses ₹2. The rounding tolerance did not change.
5. Found while creating the `.env` files: the AI service could not start from a copy of its own `.env.example`, because
   two blank price settings were rejected. Blank now means "not set".

### Found by running the real app
6. The backend could not find Atlas from this computer: Node.js cannot use its DNS settings. There is now a
   `DNS_SERVERS` setting, and the error message says how to use it. It is set in `backend/.env` here.
7. An Atlas address without a database name would have silently used a database called `test`. It now uses `ai_invoice`.
8. On Invoices, **Clear filters** after a search brought the old filter back, and a filter chosen while typing was
   lost. The Vendors search had the same fault.
9. The assistant wrote dates as 2026-12-01; they are now 01/12/2026 like everywhere else.
10. README: added Atlas setup, and the demo steps now match the words on screen.
11. Backend tests can no longer read the database address in `backend/.env`.

### Found while testing Gemini
12. Google retired the configured model, `gemini-2.5-flash`, on 1 December 2026 and answers with
    `gemini-3.5-flash-lite` instead. The app now asks for that model, records the model that really answered, and no longer
    sends a setting Google has retired (`temperature`).
13. Automated tests now fail if they ever try to create the real Gemini client.

## Problems still open

1. The 110 database tests cannot run on this computer. They run on GitHub.
2. **Privacy:** on Gemini's free plan, Google may use uploaded bills to improve its products. Do not upload real bills
   on the free plan.
3. The platform admin has no usable screen.
4. From reading the code, not run: a verified bill can be edited so its totals are wrong, and it stays verified and
   counted. If the AI service is down, a bill can be verified with no GST check.

## Pending tasks, in order

### Important next
1. Review and merge the pull request into `main`.
2. Replace the placeholder secrets before anyone else uses the app: `JWT_SECRET` and `AI_SERVICE_KEY` in
   `backend/.env`, and `INTERNAL_API_KEY` in `ai-service/.env` (it must equal `AI_SERVICE_KEY`).
3. Decide what happens when a verified bill is edited to have errors.
4. Before using real bills, move Gemini to a paid plan, then check a few real photos and scans.
5. Update `pillow`, then `nodemon`.
6. Correct the outdated documents.

### Later
7. Add-vendor form and admin screens.
8. GSTR-style reports for purchases, if wanted.
9. Deploy, then test email and file storage.

## Secrets check

- No `.env` file is tracked, and none appears anywhere in the Git history. Only `.env.example` files are there, with the
  secret values left empty.
- `backend/.env` holds the real Atlas address and `ai-service/.env` the real Gemini key; the other keys are placeholders.
  Git ignores all three `.env` files
  (checked with `git check-ignore`).
- The full history was searched for Google, OpenAI-style, AWS and GitHub keys, private keys, login tokens, and database
  or Cloudinary addresses containing passwords. The only matches were two made-up `example` database addresses in
  `backend/tests/seed.test.js`.
- Test files contain dummy passwords and one dummy signing key. They are not real secrets.
- Before the first push, every object in the Git history was searched for the real Gemini key, Atlas user, password and
  host: none found.
- A pattern search cannot prove that no secret of an unusual shape exists.
