# AI Invoice Management

**Live app:** https://ai-invoice-management-six.vercel.app (click **Try the demo**: fictional data, no sign-up)

A portfolio project for Indian small businesses: upload supplier invoices (PDF / JPG / PNG), let AI read them,
check the GST arithmetic, review and verify, track payments and due dates, see GST by month, export to Excel,
and ask questions such as *"How much do I owe Fictional Paper Supplies?"*, answered with exact figures from the
database.

> **Status (2026-12-29):** all screens are built and tested, and the app has been run in a real browser with MongoDB
> Atlas and Gemini reading 5 made-up bills. Tesseract OCR, Atlas Vector Search, Cloudinary and SMTP are implemented but
> **not verified against the real services**. It is deployed on Vercel and Render; what was checked there is listed under
> [Deployment](#deployment). See [STATUS.md](STATUS.md) and
> [Limitations](#limitations).

## Contents
[Features](#features) · [Architecture](#architecture) · [Setup](#setup-windows-powershell) · [Demo data](#demo-data) ·
[2-minute demo](#2-minute-demo-script) · [Testing and lint](#testing-and-lint) · [Deployment](#deployment) ·
[Limitations](#limitations) · [Documentation](#documentation)

## Features
| Screen | What you can do |
|---|---|
| Sign in | Register a business, log in, forgot / reset password, team invites by link |
| Dashboard | Spend, GST this month, outstanding and overdue tiles; monthly CGST / SGST / IGST / cess chart plus exact table; GST filing reminders; top vendors; overdue and due-soon lists; GST summary to Excel |
| Invoices | Upload several files with a progress bar for each; search, filters (status, payment, DD/MM/YYYY dates), sorting, pagination; refreshes itself while AI is reading; export the filtered list to Excel |
| Review | Document beside the extracted fields; edit everything including line items; low-confidence, duplicate and GST warnings next to the field they concern; save, verify, reject, retry; unsaved-change protection |
| Vendors | Created automatically from verified invoices: invoiced, paid, outstanding, overdue; edit contact details |
| Payments | Record full or partial payments (never more than the balance), filter history, owners can delete |
| AI Assistant | Questions about your own invoices, payments and GST; numbers come from the database, never from the language model |
| Notifications | Payment due / overdue, GST filing due, failed reads, duplicates; mark read |
| Settings | Business profile and GSTIN, GST filing reminder days, reminder emails, document retention, my account, password, team roles |

Built in throughout: amounts in ₹ with Indian digit grouping (₹1,34,400.00), dates as DD/MM/YYYY, money stored as
whole paise (no rounding drift), every screen has loading, empty and error states, phone layouts, keyboard access,
and each business only ever sees its own data (enforced by the backend and tested).

GST filing reminders are reminders only: the app never files returns, and every reminder says
"Confirm on the GST portal".

## Architecture
```
 React (Vite, Tailwind) ──HTTPS/JWT──► Node.js + Express API ──X-Internal-Key──► Python FastAPI AI service
  frontend/                            backend/                                 ai-service/
  • screens above                      • auth, roles, business scoping          • extraction: Gemini vision →
  • talks only to the API              • invoices, payments, vendors              PDF text parser → OCR fallback
                                       • analytics, Excel exports, chat         • GST validation rules
                                       • reminder and retention jobs            • chat planning, grounded answers
                                            │                │
                                       MongoDB (Atlas)   File storage: local disk (dev) / Cloudinary private (production)
```
The AI service has **no database access**, so it cannot read or leak another business's data.
More: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Setup (Windows PowerShell)

### Prerequisites
| Tool | Version | Notes |
|---|---|---|
| Node.js | 22.22 or newer | https://nodejs.org |
| uv (Python manager) | any recent | `powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 \| iex"`; installs Python 3.12 |
| MongoDB | 7+ | MongoDB Community Server locally (the demo data script only runs against a local database), or Atlas |
| Tesseract (optional) | 5.x | Only for reading scanned invoices without Gemini |

Tests do **not** need MongoDB: they download a temporary MongoDB binary the first time. If Windows Smart App Control blocks
it, the backend database tests cannot run on that computer; they run on GitHub. Do not turn the protection off.

### 1. Install
```powershell
cd backend;    npm install;  cd ..
cd ai-service; uv sync;      cd ..
cd frontend;   npm install;  cd ..
```

### 2. Configure
```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item ai-service\.env.example ai-service\.env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"   # -> JWT_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # -> the shared internal key
notepad backend\.env      # NODE_ENV=development, MONGODB_URI (see below), JWT_SECRET, AI_SERVICE_KEY=<shared key>
notepad ai-service\.env   # ENVIRONMENT=development, INTERNAL_API_KEY=<same shared key>, optional GEMINI_API_KEY
```
`MONGODB_URI` is `mongodb://127.0.0.1:27017/ai_invoice` for a local MongoDB, or the connection string from MongoDB Atlas
(**Connect > Drivers**; put your database password in it, and allow your IP address under **Network Access**). Without a
database name in the address the app uses `ai_invoice`. If the backend says it cannot look up the Atlas address, set
`DNS_SERVERS=1.1.1.1,8.8.8.8` in `backend/.env`.

`.env` files are git-ignored; never commit them. Outside `development`/`test` both services refuse to start without
real secrets.

### 3. Run (three terminals)
```powershell
cd ai-service; uv run python -m uvicorn main:app --reload --port 8000   # AI service
cd backend;    npm run dev                                              # API on http://localhost:5000
cd frontend;   npm run dev                                              # app on http://localhost:5173
```
Open http://localhost:5173. API docs: http://localhost:5000/api/docs.

**Privacy:** on Gemini's free plan, Google may use what you send, including uploaded bills, to improve its products
([pricing page](https://ai.google.dev/gemini-api/docs/pricing)). Use made-up bills on the free plan; real ones need a paid plan.

**AI reading limits:** 10 documents a minute per person, 50 a day per business and 200 a day for the whole app, set in
`backend/.env`. Over a limit the file is still saved and can be typed in by hand.

Without `GEMINI_API_KEY` the app still works: digital PDFs are read from their text layer, the assistant uses
rule-based planning and template answers, and scanned invoices fail with a clear message (enter them by hand).

## Demo data
Fictional companies only (`Kavya Kitchenware (Demo)`, `Rohan Electricals (Demo)`, suppliers such as
`Fictional Paper Supplies`), with invented GSTINs and emails ending in `@demo.invalid`.
```powershell
cd backend
$env:DEMO_PASSWORD='<choose one: 8+ characters, a letter and a number>'
npm run seed:demo            # local MongoDB; for Atlas: npm run seed:demo -- --allow-remote
                             # add --reset after the -- to replace an earlier demo
Remove-Item Env:DEMO_PASSWORD
```
**On a remote database** (`--allow-remote`) `DEMO_PASSWORD` is only for `accountant@demo.invalid`, because **Try the demo** on the
sign-in page publishes it (`frontend/src/config/demo.js`). Choose one you use nowhere else. The two demo owners get
`DEMO_OWNER_PASSWORD`, or a random password if it is not set. Demo accounts cannot change their password, profile, business
settings or team, and all demo visitors together get 5 document reads and 40 assistant questions a day.

Start the AI service first: every demo invoice goes through the real GST validation rules (the seed prints
"GST validation: 13 passed"). If the AI service is not running, the seed still works but warns how many invoices
could not be checked; start it and run again with `-- --reset`.
It creates 13 invoices across 6 months (paid, part paid, unpaid, overdue, due soon, awaiting review, rejected), 6
vendors, payments, reminders, an owner and an accountant. Sign in as `owner@demo.invalid`,
`accountant@demo.invalid` or `other@demo.invalid` (a second business, to show the separation).
The script refuses production, any database not on this machine and cloud storage unless you pass `--allow-remote`,
and only ever deletes the demo accounts' own data.

## 2-minute demo script
1. **(0:00) Sign in** as `owner@demo.invalid`. The dashboard shows spend, GST this month, outstanding and overdue,
   the monthly CGST/SGST/IGST chart (hover a bar or Tab to it), and the GSTR-1 and GSTR-3B due dates.
2. **(0:25) Excel:** click **GST summary (Excel)** and open the file: a month-by-month sheet with totals, and an
   invoice-wise sheet.
3. **(0:40) Invoices:** filter **Payment = Overdue**; search "Pretend". Click **Export list to Excel**.
4. **(0:55) Review:** click **Clear filters**, then open an invoice marked *Needs review*. The PDF is on the left and the fields on the right.
   Change the grand total by ₹2: a red box below it says "Grand total differs by ₹2.00". Put it back, then
   **Verify**.
5. **(1:15) Pay:** on the verified invoice click **Record a payment**, pay part of the balance, and see it as
   *Part paid*. **Vendors** now shows the new outstanding amount.
6. **(1:35) Ask:** in **AI Assistant** click "Which invoices are overdue?" The answer has the exact ₹ figures and
   links to the invoices.
7. **(1:50) Separation:** click **Log out** and sign in as `other@demo.invalid`. That business has only its own 2 invoices.

To show the AI reading a document, upload `backend/tests/fixtures/sample-invoice.pdf` (rule-based reading without a
key; Gemini with one).

## Testing and lint
```powershell
cd backend;    npm run lint; npm test; npm run docs:check   # 185 tests; OpenAPI vs routes
cd ai-service; uv run ruff check .; uv run python -m pytest -q   # 135 tests ("python -m pytest": pytest.exe may be blocked on Windows)
cd frontend;   npm run lint; npm test; npm run build        # 158 tests (Vitest + Testing Library)
```
Real backend ↔ AI service check (both running with the same key): `cd backend; npm run test:integration`.
Extraction accuracy: `cd ai-service; uv run python -m evaluation.run_eval --engine gemini` (needs a key) or
`--engine rules`. See [ai-service/evaluation/README.md](ai-service/evaluation/README.md).
GitHub Actions (`.github/workflows/ci.yml`) runs lint, tests and build for all three parts on every push.

## Deployment
**Live:** https://ai-invoice-management-six.vercel.app (frontend on Vercel, `frontend/vercel.json`; backend and AI service on the Render free
plan, `render.yaml`). Checked on 29 December 2026: the sign-in page loads, the backend reports its database connected, the
AI service is up with a Gemini key and refuses requests without the internal key. **Try the demo** signs in; the dashboard and
invoice list show the demo data; changing its password, profile, business or team is refused.
**Not working on the live site yet:** the AI Assistant (the backend's `AI_SERVICE_URL` does not reach the AI service) and opening
a demo PDF (Cloudinary is not set up). Production uses MongoDB Atlas and Cloudinary private
storage; the backend refuses to start with local file storage in production. Step by step:
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

- **Refreshing any page works:** `vercel.json` sends every path that is not a real file to `index.html`, so
  `/invoices/<id>` or `/settings` reload instead of giving a 404 (checked on Vercel).
- **Sleeping server:** the free Render plan stops the backend when idle; the first request then takes up to a minute.
  The app shows "The server is waking up…" on any screen when a request is slow or the host answers 502/503/504, and
  retries safe (GET) requests for up to 90 seconds. Saves, payments and uploads are never retried automatically.

## Limitations
- **Live site:** the AI Assistant and opening demo PDFs do not work yet (see [Deployment](#deployment)). Uploads, AI reading and the
  daily reminder job are not verified there.
- **Not verified against real services:** Tesseract OCR, Atlas Vector Search,
  Cloudinary and SMTP email. The code paths are tested with fakes only. Gemini in the assistant was checked with three
  questions on demo data.
- **Email on Render's free plan:** the usual SMTP ports are blocked there. Without email nobody can reset a forgotten
  password; see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- **AI accuracy on real bills is unknown.** Gemini read all 246 printed values on 5 made-up bills correctly
  ([results](ai-service/evaluation/results/gemini-bills.md)), but those were computer-made pictures, not camera photos. The
  rule-based reader scored 85/85 fields on 5 clean digital samples, which says little about real scans or photos.
- GST checks cover arithmetic, tax type and GSTIN format/checksum. They do not confirm a GSTIN with the government,
  and filing due dates are configurable reminders, not official dates.
- Reminder jobs run inside the API process; on a host that sleeps when idle, the daily run can be missed.
- Login tokens are kept in sessionStorage (closing the tab signs you out). An XSS bug could read them; see
  [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md).
- The frontend ships as one 526 KB JavaScript file (161 KB gzipped); splitting it by page is future work.
- "Record payment" offers up to 100 unpaid and 100 part-paid invoices. Excel exports stop at 10,000 rows and say so.
- English only; Indian formats only (₹, DD/MM/YYYY, IST).

## Documentation
| Document | Contents |
|---|---|
| [PROGRESS](PROGRESS.md) | What is done, pending and next, phase by phase |
| [SRS](docs/SRS.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [DATABASE](docs/DATABASE.md) | Requirements, design, data model |
| [API](docs/API.md) · [openapi.yaml](docs/openapi.yaml) | Endpoints, permissions, errors |
| [AUTHENTICATION](docs/AUTHENTICATION.md) · [SECURITY](docs/SECURITY.md) | Sign-in design, threat model, known gaps |
| [AI_DESIGN](docs/AI_DESIGN.md) · [AI_EVALUATION](docs/AI_EVALUATION.md) | Extraction, GST rules, assistant; evaluation |
| [TESTING](docs/TESTING.md) · [DEPLOYMENT](docs/DEPLOYMENT.md) | How to test; how to deploy |

## Project layout
```
backend/      Express API (src/routes, controllers, services, models, jobs; tests/; scripts/ incl. seedDemo.js)
ai-service/   FastAPI service (app/extraction, validation, rag; tests/; evaluation/)
frontend/     React app (src/api, components, pages, hooks; tests next to the code)
docs/         Documentation and the OpenAPI spec
render.yaml   Render Blueprint · .github/workflows/ci.yml   CI
```

All sample and demo data in this repository is fictional. Do not upload real customer invoices to a development instance.
