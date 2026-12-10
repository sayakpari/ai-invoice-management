# Development Log

Status of the AI Invoice Intelligence & Management Platform. Updated at the end of every phase.
Only work that was actually run and verified is marked complete.

## Snapshot — 2026-12-10

| Area | State | Evidence |
|---|---|---|
| Backend API (Node/Express/Mongoose) | Complete for current scope | 88/88 `node:test` tests passing |
| AI service (Python/FastAPI) | Complete (Phase 4, audited) | 96/96 pytest tests passing |
| Backend ↔ AI service integration | Verified without an LLM key | 19/19 real HTTP integration checks (`npm run test:integration`) |
| Vision LLM (Gemini) path | **Code complete, NOT run against the real API** | No `GEMINI_API_KEY` available; tested only with a fake provider |
| Tesseract OCR fallback | **Wiring verified; real OCR NOT run** | Tesseract is **not installed** on the dev machine; 12 tests run everything except the OCR engine (stubbed). Live service returns a clear `NO_EXTRACTOR` error for scans |
| Embeddings / Atlas Vector Search | **Code complete, NOT run against real services** | Needs `GEMINI_API_KEY` and an Atlas cluster; keyword fallback verified |
| Email reminders | Logic verified with a stubbed transport | No SMTP provider configured |
| Frontend (React/Vite) | Not started | — |
| Docs | 3 of 11 required documents written (see table below) | — |
| AI evaluation dataset (30–50 invoices) | Not started | — |
| Deployment (Vercel / Render / Atlas) | Not started | — |

## Phase history

### Phase 0 — Inspection & planning ✅
- Empty project directory; Node 24, npm 11, Git 2.54 present.
- No system Python → Python 3.12 provisioned with `uv`. No local MongoDB, Tesseract or Docker. No API keys configured.
- Architecture decisions recorded in `AI_DESIGN.md` (and, later, `ARCHITECTURE.md`).

### Phases 1–3, 5, 6, parts of 7–9 — Backend ✅ (commit `ea2b607`)
- Auth (JWT + bcrypt, token revocation via `tokenVersion`, password reset, team invites), RBAC (owner / accountant / platform admin), strict business isolation.
- Invoice upload (magic-byte file validation, 10 MB limit), storage abstraction (local / Cloudinary private assets), processing state machine, review/verify/reject, retry, delete.
- Duplicate detection (deterministic + fuzzy), vendor matching, payments (integer paise, atomic over-payment guard), analytics aggregations, hybrid RAG chat orchestration, notifications, idempotent reminder job, retention job, admin endpoints.
- Test runner note: Jest could not connect to MongoDB inside its VM sandbox (driver handshake error); tests use Node's built-in `node:test` with Jest's standalone `expect`.

### Phase 4 — AI service ✅ (commit `64432a5`, audited in the following commit)
Built in `ai-service/`:

| Component | File(s) | Purpose |
|---|---|---|
| Config / security / errors / money | `app/core/*` | Settings from env, shared-secret auth for internal calls, typed errors, Decimal-based rupee→paise conversion |
| Data contract | `app/schemas/invoice.py`, `api.py` | camelCase + integer paise; identical field names to the backend (enforced by contract tests) |
| LLM output schema | `app/schemas/llm_extraction.py` | What the vision model must fill (rupees as printed, nulls for missing) |
| GST validation engine | `app/validation/engine.py`, `gstin.py` | GSTIN checksum, state codes, intra/inter-state treatment, line/total arithmetic; issues tagged arithmetic / compliance / data_quality |
| Extraction | `app/extraction/*` | Gemini vision → else PDF text-layer parser → else Tesseract OCR; normalisation; confidence and uncertain fields |
| Chat planner | `app/rag/planner.py`, `time_ranges.py` | Question → whitelisted query plan (LLM, with deterministic rule fallback) |
| Answer writer | `app/rag/answer.py` | Phrases DB-computed facts; numeric grounding check rejects any amount not in the facts |
| Embeddings | `app/rag/embeddings.py` | Gemini embeddings (768-d, normalised); 503 when unconfigured so the backend uses keyword search |
| HTTP API | `app/api/*`, `main.py` | `/health`, `/v1/extract`, `/v1/validate`, `/v1/embed`, `/v1/chat/plan`, `/v1/chat/answer` |

**Bugs found and fixed during Phase 4 verification**
1. *Heuristic parser missed invoice numbers* — the label `inv` matched inside "TAX INVOICE". Fixed with word-boundary matching and trying every candidate line.
2. *Real uploads failed in the backend* (found only by the real integration run; mocked tests passed) — the AI service reports confidence for dotted paths such as `vendor.gstin`, and Mongoose `Map` keys cannot contain dots. `extraction.fieldConfidence` is now stored as an array of `{field, confidence}`; backend test fixtures now use dotted keys as a regression guard.
3. *Answer step on empty results* — the LLM is no longer called when the database found nothing; the exact "not found" note is returned, so the model cannot fill the gap with a guess.

### Phase 4 completion audit ✅ (2026-12-10)
| Check | Result |
|---|---|
| Backend tests | 88 / 88 passed |
| AI-service tests | 96 / 96 passed (84 from Phase 4 + 12 new OCR-fallback tests) |
| Real backend ↔ ai-service integration | 19 / 19 checks passed |
| Live scanned-PDF request (no OCR, no LLM) | `HTTP 422 NO_EXTRACTOR` with an actionable message — as designed |
| Tesseract | Not installed (PATH, Program Files and winget checked). Real OCR untested; documented in TESTING.md |
| Git working tree before audit | Clean at `64432a5` — no stray changes |
| Secrets scan of committed files | No API keys, `.env` files, credentials or temp files tracked; only `.env.example` templates with empty values |
| Test credentials in repo | Only obviously fake values inside test code and the integration script (e.g. `test-key`, `test-internal-key`, `test-secret-that-is-long-enough…`, passwords such as `Secur3pass`), used only against in-memory databases; the real integration run used a random key kept outside the repo |

Audit changes: added `ai-service/tests/test_ocr.py`; documented OCR status, PowerShell integration commands and
documentation coverage; no application code changed.

**Assessment:** the backend + AI-service contract is stable and verified end-to-end, so frontend work can
start against it. Real-provider paths (Gemini, Tesseract, Atlas vectors, SMTP, Cloudinary) remain unverified
until the owner supplies credentials / installs Tesseract — the frontend must surface their "not configured"
states (e.g. failed scans, keyword-search notice) rather than assume they work.

## Documentation coverage (required by the project brief)
| Document | Status |
|---|---|
| `docs/DEVELOPMENT_LOG.md` | ✅ Current |
| `docs/AI_DESIGN.md` | ✅ Current (extraction, validation, hybrid RAG, OCR, limitations) |
| `docs/TESTING.md` | ✅ Current (commands, exact results, OCR status, untested items) |
| `README.md` | ❌ Missing — next documentation task |
| `docs/SRS.md` | ❌ Missing |
| `docs/ARCHITECTURE.md` | ❌ Missing (architecture is summarised in AI_DESIGN.md for now) |
| `docs/DATABASE.md` | ❌ Missing (schemas are documented inline in `backend/src/models`) |
| `docs/API.md` + `docs/openapi.yaml` | ❌ Missing — Swagger UI at `/api/docs` is only mounted once `openapi.yaml` exists |
| `docs/SECURITY.md` | ❌ Missing (RBAC matrix lives in `backend/src/middleware/permissions.js`) |
| `docs/DEPLOYMENT.md` | ❌ Missing (Phase 11) |
| `docs/AI_EVALUATION.md` | ❌ Missing (needs the evaluation dataset and, for real numbers, a Gemini key) |

## Pending work (in order)
1. **Phase 7/8/9 UI + Frontend** — React/Vite app: auth pages, dashboard, invoice list/upload/review (side-by-side document + fields), vendors, payments, AI assistant, notifications, settings, team, admin.
2. **Remaining docs** — README, SRS, ARCHITECTURE, DATABASE, API (+ `docs/openapi.yaml` for Swagger UI), SECURITY, DEPLOYMENT (see coverage table).
3. **AI evaluation** — generate 30–50 synthetic invoices (digital, scanned, photographed, blurry, multiple layouts and GST treatments) with ground truth; measure field accuracy, timing, failure rate and cost. Real vision-LLM numbers require a `GEMINI_API_KEY` from the owner.
4. **Phase 10** — frontend tests, full security pass.
5. **Phase 11** — deployment (needs the owner's Vercel, Render, Atlas, Cloudinary and SMTP accounts; free tiers have limits — to be confirmed with the owner before enabling anything paid).
6. Optional: install Tesseract and re-run `test_ocr.py` plus a real scanned-invoice upload to verify OCR quality.

## External keys the owner must supply (none are faked)
| Variable | Where | Needed for |
|---|---|---|
| `GEMINI_API_KEY` | ai-service | Vision extraction, LLM planning/answers, embeddings — https://aistudio.google.com/apikey (check current pricing/quota terms) |
| `MONGODB_URI` | backend | Production database (MongoDB Atlas) |
| `CLOUDINARY_*` | backend | Production document storage (Render disks are ephemeral) |
| `SMTP_*` | backend | Password-reset and reminder emails |
| `INTERNAL_API_KEY` / `AI_SERVICE_KEY` | both | Shared secret between services — generate locally, same value in both |
