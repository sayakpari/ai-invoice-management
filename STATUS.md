# Project status audit

**Live app:** https://ai-invoice-management-six.vercel.app

Updated 2026-12-29 for the deployment and the demo login. Audit date: 2026-12-28. Branch `feature/complete-app`. First audited at commit `93be901`, then updated after the fixes below.

**Decision (2026-12-28): this app is for supplier bills only.** Sales invoices, customers, a product catalogue and PDF
export are out of scope.

## Summary

- **The full app now runs on this computer with MongoDB Atlas.** All three parts were started and tested together in
  a real browser (Microsoft Edge), with real data in Atlas.
- Every step of the README demo works, after the fixes listed below.
- One business cannot see or change another business's bills, on screen or by calling the API directly.
- **Every automated test passes on GitHub Actions (Linux)**, including the backend tests that need a database and
  cannot run on this computer. They are never run against Atlas.
- **Gemini works in the assistant.** Three questions on demo data were answered correctly, after three fixes (below).
- **Gemini reads photos and scans.** On 5 made-up bills uploaded in the browser it read all 246 printed values correctly.
  These were computer-made pictures, so accuracy on real bills is still unknown.
- **The app is deployed** (frontend on Vercel, backend and AI service on Render). See the Deployment row for what was checked.
- Not tested: Atlas vector search, email and cloud file storage.

## What was run

| Check | Result |
|---|---|
| Install: backend, frontend, AI service | OK |
| Backend lint | Passed |
| Backend tests | 185 tests. On this computer the 49 that need no database pass; Windows blocks the temporary database for the other 136, which run on GitHub Actions (the job fails if any test fails or is cancelled) |
| GitHub Actions | First run ever, 28 December: backend, AI service and frontend jobs all passed |
| Backend API docs check | Passed, 52 of 52 routes match |
| AI service lint and tests | Passed, 135 of 135. None of them can call Gemini |
| Frontend lint | 0 errors, 15 warnings |
| Frontend tests | Passed, 158 of 158 (they use a fake backend) |
| Frontend build | OK. Warning: the main file is 532 kB, over the 500 kB advice |
| Start AI service | OK, with a Gemini key. Google's replies name the model `gemini-3.5-flash-lite` |
| AI reading of 5 made-up bills, in Edge | **246 of 246 printed values correct**, and nothing invented for the 27 values that are not on the bills. Per field: `ai-service/evaluation/results/gemini-bills.md` |
| Start backend | OK, connected to Atlas |
| Demo data | OK: loaded into an empty Atlas database, 13 bills, all passed the GST checks |
| Limits, GST re-check and confirmations, running app with Atlas | 13 of 13 checks passed, with a stand-in host that made the AI service "sleep". Verify waited 12.5 seconds, then the GST check ran |
| 3 assistant questions with Gemini, in Edge, demo data | All 3 correct against separately calculated figures. Details below |
| README demo, in Edge | All 7 steps work |
| Feature test, in Edge | Two new test businesses, covering every feature marked "Tested in Edge" below. They were deleted afterwards |
| Reading 5 sample invoices without AI | 85 of 85 fields correct. These are clean, made-up PDFs, so real invoices will score lower |
| Dependency check | Frontend: 0 issues. Backend: 0 issues (fixed). AI service: 1 (`pillow`, no fixed version exists yet, see open problems) |

**About the MongoDB block:** reinstalling the backend packages for this audit deleted the previously downloaded MongoDB
copy. Windows blocks the fresh one. The project notes record 127 of 127 passing on 24 December, so the old copy may
have worked. The block was not bypassed.

## Features

"Tested in Edge" means a real browser, the real backend and AI service, and the Atlas database.

| Feature | Status | Evidence (file or test) | What is left |
|---|---|---|---|
| Login and roles | Done | Tested in Edge: register, login, wrong password, logout, staying signed in after a reload. An accountant has no Delete button and the API refuses (403) | Password reset by email not tested; without email the page says so. The platform admin has no screens |
| Customers | Out of scope | Decision above | Nothing |
| Vendors | Done (view and edit) | Tested in Edge: created by verifying a bill, not duplicated, edits are kept | No add or delete |
| Product catalogue | Out of scope | Decision above | Nothing |
| Sales invoices | Out of scope | Decision above; also in `docs/SRS.md` | Nothing |
| HSN/SAC format check | Done | Ran live: `ABC!` gives a warning; 4, 6 and 8 digit codes pass. `validation/engine.py`, `test_validation.py` | It checks the format only, not whether the code exists |
| Bill upload | Done | Tested in Edge: PDF, photos and a scan stored, read and shown; wrong file type refused. AI reading limits per person, business and whole app | Nothing |
| Bill edit and delete | Done | An edit that causes GST errors on a verified bill must be confirmed and is logged. Tested in Edge: edits are kept after a reload, unsaved changes are protected, a deleted bill is gone | Nothing |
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
| AI Assistant | Done | Tested in Edge with Gemini (3 questions) and with rules | Only a few questions tried |
| Input validation and error handling | Done | Tested live: clear 400, 401, 403 and 404 answers; 31 February is refused on screen and by the API | Nothing |
| Tests | Done | 185 backend, 135 AI service and 158 frontend tests, run by GitHub Actions on every push | Nothing |
| Documents | Done | README and `docs/` updated on 28 December. `PROGRESS.md` and `docs/DEVELOPMENT_LOG.md` are kept as history | Nothing |
| Deployment | Live | Checked 29 December: the sign-in page and page refreshes work on Vercel, the backend reports its database connected, the AI service has a Gemini key and refuses requests without the internal key | **Not working:** AI Assistant (404, wrong `AI_SERVICE_URL` on the backend) and opening demo PDFs (Cloudinary not set up). Uploads, AI reading, email and the daily reminder job are not checked on the live site |
| Demo login | Done | Checked live on 29 December: **Try the demo** signs in, dashboard and 11 invoices shown; 8 attempts to change or delete the password, profile, account, business or team refused (403); deleting an invoice refused; the public password does not open the demo owner; one visitor signing out leaves others signed in. Daily limits: tested on GitHub Actions only | Visitors share one account, so they see each other's changes. Run the seed again to clean up |

Not tested with real services: email, Cloudinary and Atlas vector search need accounts.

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

### Second round (28 December)
14. AI reading now has limits, set by environment variables: per person per minute (10), per business per day (50), whole
    app per day (200). Over a limit the file is saved and can be typed in.
15. If the GST check could not run, verifying runs it again and waits up to 90 seconds for a sleeping AI service. If it
    still cannot run, the user must confirm. The assistant had the same problem (it gave up after 30 seconds) and now waits.
16. An edit that causes GST errors on a verified bill, or cannot be checked, is saved only after confirming, and the
    activity log records it.
17. `render.yaml` and `docs/DEPLOYMENT.md` now deal with the SMTP ports Render's free plan blocks. When email is not set up,
    the forgot-password page says so, with the same answer for every address. A mail error no longer reveals that an
    account exists.
18. `nodemon` has no fixed release, so its vulnerable part (`minimatch`) is forced to a fixed version.

### Assistant questions with Gemini
| Question | Answer | Correct |
|---|---|---|
| How much do I still owe Fictional Paper Supplies? | ₹11,210.00, invoice FPS/D/102, overdue | Yes |
| Which vendor have I been invoiced the most by since 1 October 2026? | Sample Circuit Works, ₹61,360.00 | Yes |
| Which invoice was for barcode scanners? | SCW-D-202, Sample Circuit Works | Yes, after a fix |

19. The first run said no invoice had barcode scanners. Bills verified before the Gemini key was added were invisible to
    search by meaning. Keyword search now covers them.
20. A correct answer was thrown away because it repeated the year from the question. That is now allowed.
21. Answers showed stray `**` symbols. They are now plain text.

In the second run Google answered one request with "503 busy"; the rules took over and the answer was still right. The
answer to the third question was worded by the template, because the safety check rejected Gemini's wording. No Gemini
limit was reached.

## Problems still open

1. The 136 database tests cannot run on this computer. They run on GitHub.
2. **Privacy:** on Gemini's free plan, Google may use uploaded bills to improve its products. Do not upload real bills
   on the free plan.
3. The platform admin has no usable screen.
4. **`pillow` cannot be fixed yet.** CVE-2026-137940 is to be fixed in 13.1.0, which was not on PyPI on 28 December; 13.0.0 is
   the newest. The flaw is in `ImageMath`, which this app does not use.
5. Without email, nobody can reset a forgotten password.
6. If sending an invite email fails, the new team member is created but the owner sees an error and no link (from reading
   the code, not run).
7. Assistant questions do not count towards the daily AI reading limits (demo visitors have their own daily limit).

## Pending tasks, in order

### Important next
1. Review and merge the pull request into `main`.
2. Replace the placeholder secrets before anyone else uses the app: `JWT_SECRET` and `AI_SERVICE_KEY` in
   `backend/.env`, and `INTERNAL_API_KEY` in `ai-service/.env` (it must equal `AI_SERVICE_KEY`).
3. Set `AI_READS_PER_DAY_TOTAL` below the daily limit Google shows for the project in AI Studio.
4. Before using real bills, move Gemini to a paid plan, then check a few real photos and scans.
5. Update `pillow` to 13.1.0 when it is released.

### Later
6. Add-vendor form and admin screens.
7. GSTR-style reports for purchases, if wanted.
8. On the live site: fix `AI_SERVICE_URL`, set up Cloudinary and seed the demo again, then test the assistant, uploads and email.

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
