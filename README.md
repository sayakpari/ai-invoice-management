# AI Invoice Intelligence & Management Platform

A portfolio project for Indian small businesses: upload supplier invoices (PDF / JPG / PNG), let AI extract the
data, check GST arithmetic and compliance indicators, review and approve, track payments and due dates, and ask
questions such as *"How much do I owe Sharma Traders?"* — answered with exact figures from the database.

> **Status (2026-12-10):** backend API and Python AI service are built and tested; the React frontend has its
> application shell and sign-in (registration, login, session restore, logout) — feature pages are not built yet. Several external integrations (Gemini, Tesseract OCR, Atlas Vector Search, Cloudinary, SMTP) are
> implemented but **not yet verified against the real services** — see [Status](#status).

## Contents
- [What it does](#what-it-does) · [Architecture](#architecture) · [Status](#status)
- [Quick start (Windows PowerShell)](#quick-start-windows-powershell) · [Quick start (bash)](#quick-start-macos--linux--git-bash)
- [Configuration](#configuration) · [Testing](#testing) · [Documentation](#documentation) · [Project layout](#project-layout)

## What it does
| Area | Highlights |
|---|---|
| Accounts | Business registration, JWT login, owner / accountant / platform-admin roles, team invites, strict per-business data isolation |
| Invoices | Upload with content-type sniffing, background AI extraction, side-by-side review, original AI output kept separate from human corrections, verify / reject / retry / manual entry |
| AI extraction | Gemini vision → PDF text-layer parser → Tesseract OCR fallback; per-field confidence and uncertain-field flags; never invents values |
| GST checks | Deterministic Python rules: totals, CGST/SGST/IGST treatment, GSTIN checksum, line items — arithmetic errors kept separate from compliance indicators |
| Duplicates | Exact (file hash, vendor + invoice number) and fuzzy scoring; never deletes anything |
| Payments | Integer paise, partial payments, atomic over-payment protection, derived overdue status |
| Assistant | Hybrid RAG: database aggregations for numbers, semantic/keyword search for document content, numeric grounding check on every answer |
| Dashboard | Totals, overdue, due this week, GST breakdown, monthly series, top vendors — all from MongoDB |
| Reminders | Due-in-3-days / 1 day / today / overdue notifications, idempotent; email only with SMTP + opt-in, with retries |

## Architecture
```
 React (Vite) ──HTTPS/JWT──► Node.js + Express API ──X-Internal-Key──► Python FastAPI AI service
  [planned]                   • auth, roles, business scoping            • extraction (Gemini / PDF text / OCR)
                              • invoices, payments, vendors              • GST validation engine
                              • analytics, chat orchestration            • chat planning + grounded answers
                              • reminder & retention jobs                • embeddings
                                   │            │
                              MongoDB (Atlas)   Document storage (local disk in dev, Cloudinary private assets)
```
The AI service is **stateless and has no database access**: it can never read or leak another business's data.
Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Status
| Component | Implemented | Tested | Notes |
|---|---|---|---|
| Backend REST API (49 operations) | ✅ | ✅ 100 automated tests | Against in-memory MongoDB |
| Python AI service | ✅ | ✅ 96 automated tests | Gemini replaced by a fake provider in tests |
| Backend ↔ AI service over HTTP | ✅ | ✅ 19/19 real integration checks | Without an LLM key (rule-based paths) |
| Swagger UI (`/api/docs`) | ✅ | ✅ served from `docs/openapi.yaml`; spec checked against routes | |
| Gemini vision / LLM chat / embeddings | ✅ | ❌ not run against the real API | Needs `GEMINI_API_KEY` |
| Tesseract OCR | ✅ | ⚠️ wiring only (engine stubbed) | Tesseract not installed on the dev machine |
| Atlas Vector Search | ✅ | ❌ | Needs an Atlas cluster + vector index; local cosine and keyword modes are tested |
| Cloudinary storage | ✅ | ❌ | Local disk storage is tested |
| SMTP email | ✅ | ⚠️ with a stubbed transport | No SMTP provider configured |
| React frontend — shell (routing, layout, navigation) | ✅ | ✅ automated tests + real-browser check | — |
| React frontend — registration, login, logout, session restore | ✅ | ✅ 28 automated tests (mocked backend) + 20-step real-browser check against the real backend | Token in memory + sessionStorage — see [AUTHENTICATION](docs/AUTHENTICATION.md) |
| React frontend — dashboard and feature pages | ❌ planned | — | Next milestones |
| AI accuracy evaluation | ❌ planned | — | [docs/AI_EVALUATION.md](docs/AI_EVALUATION.md) |
| Deployment | ❌ planned | — | [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |

## Quick start (Windows PowerShell)

### Prerequisites
| Tool | Version | Install |
|---|---|---|
| Node.js | 22.22 or newer (developed on 24; the frontend's React Router 8 requires 22.22+) | https://nodejs.org |
| uv (Python manager) | any recent | `powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 \| iex"` — installs Python 3.12 for you |
| MongoDB | 7+ | Either a free MongoDB Atlas cluster (https://www.mongodb.com/atlas) or MongoDB Community Server locally |
| Tesseract (optional) | 5.x | https://github.com/UB-Mannheim/tesseract/wiki — only for OCR of scanned invoices |

Tests do **not** need MongoDB installed (they download a temporary MongoDB binary on first run).

### 1. Install
```powershell
cd "D:\path\to\GST MANAGEMENT"
cd backend;    npm install;  cd ..
cd ai-service; uv sync;      cd ..
cd frontend;   npm install;  cd ..
```

### 2. Configure
```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item ai-service\.env.example ai-service\.env
# Generate two secrets:
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"   # -> JWT_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # -> shared internal key
notepad backend\.env      # set MONGODB_URI, JWT_SECRET, AI_SERVICE_KEY=<shared key>
notepad ai-service\.env   # set INTERNAL_API_KEY=<same shared key>; optionally GEMINI_API_KEY
```
Never commit `.env` files (they are git-ignored).

### 3. Run (two terminals)
```powershell
# Terminal 1 — AI service on http://localhost:8000
cd ai-service
uv run python -m uvicorn main:app --reload --port 8000

# Terminal 2 — API on http://localhost:5000
cd backend
npm run dev

# Terminal 3 — web app on http://localhost:5173 (proxies /api and /health to port 5000)
cd frontend
npm run dev
```
Open http://localhost:5173 and create an account on the registration page (use made-up details — the database is yours).
The badge in the top bar shows whether the backend is reachable.
The frontend needs no `.env` in development; see `frontend/.env.example` (no secrets may ever go there).
Check: `Invoke-RestMethod http://localhost:8000/health` and `Invoke-RestMethod http://localhost:5000/health`.
API documentation: http://localhost:5000/api/docs

Optional platform admin (credentials from environment variables, never from the command line history):
```powershell
$env:ADMIN_EMAIL='ops@example.com'; $env:ADMIN_PASSWORD='<at least 12 characters>'; npm run create-admin
Remove-Item Env:ADMIN_PASSWORD
```

### Example: register, upload, ask
```powershell
$s = Invoke-RestMethod -Method Post http://localhost:5000/api/auth/register -ContentType 'application/json' `
  -Body '{"name":"Demo Owner","email":"demo@example.com","password":"Passw0rd1","businessName":"Demo Traders"}'
$h = @{ Authorization = "Bearer $($s.token)" }
# Windows PowerShell 5.1 has no -Form; curl.exe ships with Windows 10/11:
curl.exe -s -H "Authorization: Bearer $($s.token)" -F "file=@backend/tests/fixtures/sample-invoice.pdf;type=application/pdf" http://localhost:5000/api/invoices/upload
Invoke-RestMethod http://localhost:5000/api/invoices -Headers $h
```

## Quick start (macOS / Linux / Git Bash)
```bash
cd backend && npm install && cp .env.example .env && cd ..
cd ai-service && uv sync && cp .env.example .env && cd ..
# edit both .env files as above, then in two terminals:
cd ai-service && uv run python -m uvicorn main:app --reload --port 8000
cd backend && npm run dev
```

## Configuration
All variables are documented in [`backend/.env.example`](backend/.env.example) and
[`ai-service/.env.example`](ai-service/.env.example). The essentials:

| Variable | Service | Required | Purpose |
|---|---|---|---|
| `MONGODB_URI` | backend | yes | MongoDB connection string |
| `JWT_SECRET` | backend | production (≥ 32 chars) | Signs login tokens; a dev-only default is used otherwise |
| `PROCESSING_STALE_MS` | backend | no (15 min) | When an interrupted processing job counts as abandoned and becomes retryable |
| `AI_SERVICE_URL` | backend | no (default `http://localhost:8000`) | Where the AI service runs |
| `AI_SERVICE_KEY` / `INTERNAL_API_KEY` | both | production | Same shared secret on both sides |
| `CORS_ORIGINS` | backend | production | Comma-separated allowed browser origins |
| `STORAGE_DRIVER` + `CLOUDINARY_*` | backend | production | `cloudinary` for durable private document storage |
| `VECTOR_SEARCH_MODE` | backend | no (`local`) | `atlas` after creating the Atlas vector index |
| `SMTP_*`, `EMAIL_FROM` | backend | no | Password reset, invites, reminder emails |
| `GEMINI_API_KEY` | ai-service | no | Enables vision extraction, LLM chat and embeddings. **May incur cost** — check Google's current pricing |
| `TESSERACT_CMD` | ai-service | no | Path to `tesseract.exe` if not on PATH |

Without `GEMINI_API_KEY` the platform still works: digital PDFs are parsed from their text layer, the assistant uses
rule-based planning and template answers, and document search falls back to keyword search. Scanned invoices need
Gemini or Tesseract (otherwise they fail with a clear message and can be entered manually).

## Testing
```powershell
cd backend;    npm test                      # 100 tests
cd ai-service; uv run python -m pytest -q    # 96 tests (use "python -m pytest"; pytest.exe may be blocked by Windows App Control)
cd backend;    npm run docs:check            # openapi.yaml vs. real Express routes
cd frontend;   npm test                      # 47 tests (Vitest + React Testing Library)
cd frontend;   npm run build                 # production build into frontend/dist
```
Real end-to-end check (both services running, same key on both sides) — see [docs/TESTING.md](docs/TESTING.md):
```powershell
cd ai-service; $env:INTERNAL_API_KEY='<k>'; uv run python -m uvicorn main:app --port 8000
cd backend;    $env:AI_SERVICE_KEY='<k>';  npm run test:integration   # 19 checks
```

Latest results (2026-12-10): backend **100/100**, AI service **96/96**, frontend **47/47**, integration **19/19**, OpenAPI check **49/49 operations**.

## Documentation
| Document | Contents |
|---|---|
| [SRS](docs/SRS.md) | Requirements with implementation / test status |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Services, request flows, state machine, design decisions |
| [DATABASE](docs/DATABASE.md) | Collections, fields, indexes, money and date conventions |
| [AUTHENTICATION](docs/AUTHENTICATION.md) | Login/registration contract, token storage decision, flows, XSS limitation |
| [API](docs/API.md) · [openapi.yaml](docs/openapi.yaml) | Endpoints, permissions, errors, workflows; internal AI-service API |
| [AI_DESIGN](docs/AI_DESIGN.md) | Extraction, GST engine, hybrid RAG, prompts, grounding |
| [SECURITY](docs/SECURITY.md) | Threat model, controls, RBAC matrix, known gaps |
| [TESTING](docs/TESTING.md) | How to run tests, exact results, what is not tested |
| [DEPLOYMENT](docs/DEPLOYMENT.md) | Planned Vercel / Render / Atlas deployment |
| [AI_EVALUATION](docs/AI_EVALUATION.md) | Evaluation plan (no results yet) |
| [DEVELOPMENT_LOG](docs/DEVELOPMENT_LOG.md) | Phase history and current status |

## Project layout
```
backend/      Node.js + Express API  (src/routes, controllers, services, models, middleware, jobs; tests/; scripts/)
ai-service/   Python FastAPI service (app/extraction, validation, rag, schemas, api; tests/)
docs/         Documentation and OpenAPI spec
frontend/     React + Vite app (src/api, components, config, hooks, layouts, pages) — shell only so far
```

All sample data in this repository is synthetic. Do not upload real customer invoices to a development instance.
