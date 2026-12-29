# Deployment

> **Status: live at https://ai-invoice-management-six.vercel.app** since December 2026. Steps marked "not verified" below are still unchecked. `render.yaml` (backend + AI service) and
> `frontend/vercel.json` follow this guide. Hosting providers
> change their free tiers, limits and prices; check current terms before creating anything, and do not enable a
> paid plan without deciding to.

## Target topology
| Part | Host | Notes |
|---|---|---|
| Frontend (React/Vite) | Vercel | `frontend/vercel.json` (SPA rewrites, security headers) |
| Backend API | Render — Node web service | Root `backend/`, start `npm start` |
| AI service | Render — Python web service | Root `ai-service/` |
| Database | MongoDB Atlas | Also hosts the vector search index |
| Documents | Cloudinary (private authenticated assets) | Render instance disks are ephemeral — `local` storage would lose files |
| Email | Any SMTP provider (Brevo, Resend, SendGrid, …) | Optional. **Render's free plan blocks the usual SMTP ports**: see section 3a |
| LLM | Google Gemini API | Optional; may be billed |

## Quick path: Render Blueprint + Vercel
1. Create the MongoDB Atlas cluster and the Cloudinary account first (sections 1 and below); keep their values ready.
2. Render → **New → Blueprint** → pick this repository. Render reads `render.yaml` and creates `invoice-ai` and
   `invoice-api` on the **free** plan. It generates `JWT_SECRET` and the shared `INTERNAL_API_KEY`/`AI_SERVICE_KEY`
   itself, and asks for every value marked `sync: false` (MongoDB URI, Cloudinary, URLs, optional Gemini and SMTP).
3. After the first deploy, set `AI_SERVICE_URL` on `invoice-api` to the AI service's `https://…onrender.com` URL.
4. Vercel → import the repository, root directory `frontend`, set `VITE_API_BASE_URL` to the API's URL, deploy.
5. Put the Vercel URL into `CORS_ORIGINS` and `FRONTEND_URL` on `invoice-api` and redeploy it.
6. Run the post-deployment checklist (section 5).

The backend refuses to start in production without a real `JWT_SECRET`, `AI_SERVICE_KEY`, `MONGODB_URI` and
Cloudinary storage, so a half-configured deploy fails loudly instead of losing documents.

## 1. MongoDB Atlas
1. Create a project and a cluster; create a database user with a strong generated password.
2. Network access: allow the backend's outbound addresses (Render's documentation lists them per region), or
   `0.0.0.0/0` only if you accept the risk and rely on the strong password.
3. Copy the driver connection string → `MONGODB_URI` (include a database name, e.g. `/ai_invoice`).
4. Indexes are created by the backend at start-up (`syncIndexes`).
5. After the first verified invoice exists, create the **Atlas Vector Search** index on `invoicechunks`
   (definition in `DATABASE.md`), named like `ATLAS_VECTOR_INDEX`, then set `VECTOR_SEARCH_MODE=atlas`.

## 2. AI service on Render
| Setting | Value |
|---|---|
| Root directory | `ai-service` |
| Build command | `pip install uv && uv sync --frozen --no-dev` |
| Start command | `uv run --no-dev uvicorn main:app --host 0.0.0.0 --port $PORT` |
| Health check path | `/health` |
| Environment | `ENVIRONMENT=production`, `INTERNAL_API_KEY=<random 32+ bytes>`, optional `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_EMBEDDING_MODEL` |

Tesseract is a system package. A native Python service may not allow installing it; a Docker-based service
(`apt-get install -y tesseract-ocr`) would be needed. **Not verified.** Without Tesseract and Gemini, scanned
invoices fail with `NO_EXTRACTOR` and can be entered manually.

## 3. Backend on Render
| Setting | Value |
|---|---|
| Root directory | `backend` |
| Build command | `npm ci --omit=dev` |
| Start command | `npm start` |
| Health check path | `/health` |

Environment variables (production refuses to start without the first three):
```
NODE_ENV=production
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/ai_invoice?retryWrites=true&w=majority
JWT_SECRET=<random, at least 32 characters>
AI_SERVICE_KEY=<same value as INTERNAL_API_KEY>
AI_SERVICE_URL=https://<ai-service>.onrender.com
CORS_ORIGINS=https://<frontend>.vercel.app
FRONTEND_URL=https://<frontend>.vercel.app
TRUST_PROXY=true
STORAGE_DRIVER=cloudinary
CLOUDINARY_CLOUD_NAME=...   CLOUDINARY_API_KEY=...   CLOUDINARY_API_SECRET=...
VECTOR_SEARCH_MODE=local     # switch to atlas after creating the index
AI_READS_PER_USER_PER_MINUTE=10   AI_READS_PER_BUSINESS_PER_DAY=50   AI_READS_PER_DAY_TOTAL=20   # see section 3b
AI_READS_DEMO_PER_DAY=5   AI_CHATS_DEMO_PER_DAY=40   # shared by all demo visitors; these are also the defaults
AI_WAKE_TIMEOUT_MS=90000     # how long to wait for a sleeping AI service
# Optional email, see section 3a. Free plan: 2525 (not verified). Paid plan: 587.
SMTP_HOST=... SMTP_PORT=2525 SMTP_USER=... SMTP_PASS=... EMAIL_FROM="AI Invoice Management <no-reply@your-domain>"
ENABLE_SCHEDULER=true
```
`docs/openapi.yaml` must be present in the deployed tree for `/api/docs` (the Render root directory `backend`
still clones the whole repository, so `../docs` exists — verify on first deploy).

Create the platform admin once from a Render shell: `ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run create-admin`.

**Scheduling caveat:** jobs run inside the API process. If the instance sleeps when idle, the daily reminder job
can be missed. Options: an always-on instance, or an external scheduler that wakes the service and calls
`POST /api/admin/jobs/run` with an admin token (store that token as a secret in the scheduler).

### 3a. Email on Render
Render blocks outgoing port 25 on every plan, and **465 and 587 on free web services**
([Render: blocked ports](https://render.com/docs/outbound-connections)). Ordinary SMTP settings therefore time out on the
free plan. Choices:

| Choice | Notes |
|---|---|
| No email (leave `SMTP_HOST` blank) | The app works. The forgot-password page says that email is not set up, and team invite links are shown on screen to copy. **Nobody can reset a forgotten password**, so keep a second owner account |
| Port 2525 on the free plan | `render.yaml` sets this. 2525 is not on Render's blocked list and some providers accept it ([Brevo](https://developers.brevo.com/docs/smtp-integration)). **Not verified**, and Render itself recommends a provider's web API instead, which this app does not support yet |
| A paid Render plan | Use `SMTP_PORT=587` |

### 3b. AI reading limits
Every upload and every "Try reading again" counts as one read. When a limit is reached the file is still saved, and the
user can type the details in. Counters are kept in MongoDB; days follow Indian time; 0 turns AI reading off. Set
`AI_READS_PER_DAY_TOTAL` well below your Gemini plan's daily limit, which Google shows per project in AI Studio
(`render.yaml` starts at 20). When Google answers "503 busy", one read is tried up to 3 times. Assistant
questions are **not** counted here; they have their own limit of 20 a minute per IP address.

### 3c. Sleeping AI service
A free service sleeps after 15 minutes without requests and takes about a minute to wake. Verifying a bill, editing a
verified bill and asking the assistant wait up to `AI_WAKE_TIMEOUT_MS` for it. An upload is not repeated automatically,
because each read may cost money: if it fails, use "Try reading again".

## 4. Frontend on Vercel
Root directory `frontend`, build `npm run build`, output `dist` (already in `frontend/vercel.json`), environment
`VITE_API_BASE_URL=https://<backend>.onrender.com` (no `/api` suffix: the app adds it).
Add the Vercel URL to `CORS_ORIGINS` and `FRONTEND_URL` on the backend.

## 5. Post-deployment checklist
- [ ] `GET https://<ai-service>/health` → `status: ok`; check `llmConfigured` and `ocrAvailable`
- [ ] `GET https://<backend>/health` → `db: connected`
- [ ] `POST /v1/validate` on the AI service **without** the key → 401
- [ ] Register, upload the synthetic `backend/tests/fixtures/sample-invoice.pdf`, verify, pay, ask the assistant
- [ ] Document download works and the Cloudinary asset is not publicly reachable by URL
- [ ] Password reset email arrives (if SMTP configured); otherwise the page says email is not set up
- [ ] Leave the AI service idle for 20 minutes, then verify a bill: it waits, then the GST check runs
- [ ] `/admin/health` shows the AI service reachable and the expected integrations
- [ ] Repeat the integration check (`npm run test:integration`) pointing `AI_SERVICE_URL` at the deployed AI service
- [ ] No secrets in build logs

## 6. Local production-like run (PowerShell)
```powershell
# AI service
cd ai-service; $env:ENVIRONMENT='production'; $env:INTERNAL_API_KEY='<k>'; uv run python -m uvicorn main:app --port 8000
# Backend (needs a reachable MongoDB)
cd backend; $env:NODE_ENV='production'; $env:MONGODB_URI='<uri>'; $env:JWT_SECRET='<32+ chars>'; $env:AI_SERVICE_KEY='<k>'; npm start
```
