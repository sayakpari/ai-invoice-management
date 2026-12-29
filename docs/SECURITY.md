# Security

Scope: the backend API, the AI service and the frontend as built on 2026-12-28. The app is deployed on Vercel and
Render; hosting controls have not been reviewed. Demo accounts (`@demo.invalid`) have a public password: `middleware/demo.js` stops changes to
their password, profile, business and team, and `aiLimitService.js` gives them small daily limits. For token storage in the browser see [AUTHENTICATION.md](AUTHENTICATION.md).

## 1. Assets and threats
| Asset | Main threats |
|---|---|
| Invoice documents and financial data | Cross-business access, public file URLs, leakage through the AI assistant |
| User accounts | Credential stuffing, weak passwords, stolen tokens, account enumeration |
| Business integrity | Over-payment races, silent overwrites of AI output, duplicate invoices |
| Secrets (JWT, Gemini, Cloudinary, SMTP, internal key) | Committed to git, logged, exposed in errors |
| AI components | Prompt injection via uploaded documents or chat, invented numbers, model asked to query other businesses |

## 2. Authentication
| Control | Implementation | Tested |
|---|---|---|
| Password hashing | bcrypt, 12 rounds (`authService.js`) | ✅ hash stored, never returned |
| Password policy | 8–128 chars, at least one letter and one digit (zod) | ✅ |
| Tokens | JWT HS256, `JWT_EXPIRES_IN` (default 1 day), algorithm pinned on verify | ✅ forged / wrong-secret tokens rejected |
| Revocation | `tokenVersion` in the token must equal the DB value; bumped on logout, password change/reset, deactivation | ✅ |
| User reloaded per request | Role and `businessId` come from the database, never from token claims or the request | ✅ |
| No account enumeration | Same error for unknown email and wrong password; dummy bcrypt compare equalises timing; forgot-password gives every address the same answer (including "email is not set up") and does not wait for the mail server | ✅ (response equality, with email off, on and failing) |
| Reset / invite tokens | 32 random bytes, stored as SHA-256, compared in constant time; single use; 1 h (reset) / 72 h (invite) | ✅ single use |
| Brute force | Auth routes rate-limited to 30 / 15 min per IP | ⚠️ limiter configured; skipped in tests unless `TEST_RATE_LIMIT` is set |
| Production secret checks | Startup fails without `MONGODB_URI`, `JWT_SECRET` (≥ 32 chars) and `AI_SERVICE_KEY` | Manual review |

## 3. Authorization and tenant isolation
- `requireBusiness` blocks platform admins from every business endpoint; `requirePermission` checks the matrix below.
- Every service query includes `businessId` from the session. Requests for another business's ids return **404**,
  identical to a non-existent id. A `businessId` sent by the client is rejected by strict validation or ignored.
- Conversations are additionally private to the user who created them.
- Platform admins see metadata only (users, failure file names/errors, activity, health) — never amounts or documents.

**Tested** (`isolation.test.js`): read / edit / verify / reject / reprocess / download / delete / pay across businesses,
list and analytics scoping, client-supplied `businessId`, conversation isolation, accountant limits, deactivated users,
last-owner protection, admin separation.

### Permission matrix (`backend/src/middleware/permissions.js`)
| Permission | Owner | Accountant | Admin |
|---|:-:|:-:|:-:|
| business:read | ✅ | ✅ | |
| business:update, business:delete | ✅ | | |
| team:read | ✅ | ✅ | |
| team:manage | ✅ | | |
| invoice:upload, invoice:read, invoice:edit, invoice:verify, invoice:reject | ✅ | ✅ | |
| invoice:delete | ✅ | | |
| vendor:read, vendor:update | ✅ | ✅ | |
| payment:read, payment:create | ✅ | ✅ | |
| payment:delete | ✅ | | |
| analytics:read, ai:chat, notification:read | ✅ | ✅ | |
| activity:read | ✅ | | |
| admin:users, admin:health, admin:failures, admin:activity, admin:jobs | | | ✅ |

## 4. Input handling
| Control | Detail |
|---|---|
| Schema validation | zod on every body, query and path parameter; strict bodies reject unknown keys; parsed values only (`req.valid`) |
| NoSQL operator injection | Keys starting with `$` or containing `.` are stripped from bodies and params; query values must match primitive zod types. Mongoose `sanitizeFilter` is intentionally **not** enabled because services build trusted `$expr` filters (`config/db.js`). Tested with operator payloads. |
| Regex search | User text is escaped before `$regex` (`escapeRegex`) |
| JSON size | 1 MB limit |
| Uploads | Allowlist PDF/JPEG/PNG by extension **and** declared MIME **and** magic bytes (must all agree); `MAX_UPLOAD_MB` (10); one file; memory storage; file name stripped of path separators and control characters. Tested with spoofed content. |
| Path traversal (local storage) | Keys must match `^<24 hex>/[\w.-]+$` and resolve inside `LOCAL_STORAGE_DIR` |
| Error output | Uniform JSON; stack traces never returned in production; AI service returns no traces |

## 5. Documents and data protection
- Documents are served only through `GET /api/invoices/{id}/document` after auth + business check, with
  `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`. There are no public file URLs.
- Cloudinary driver uses private *authenticated* assets fetched server-side (**implemented, not yet tested against Cloudinary**).
- `local` storage writes under `backend/storage/` (git-ignored) — development only.
- Retention: optional per-business deletion of stored originals; account deletion removes all business data and files.
- Activity logs never contain secrets or document contents (they do store client IP addresses).

## 6. Service-to-service security
- The AI service requires `X-Internal-Key` on all `/v1/*` routes, compared with `hmac.compare_digest`.
- With `ENVIRONMENT=production` and no key configured, the AI service refuses requests (503). In development
  without a key it is open — **bind it to localhost** (`--host 127.0.0.1`, the uvicorn default).
- The AI service has no database credentials and never receives a business id.
- Interactive AI-service docs (`/docs`) are disabled in production.

## 7. AI-specific controls
| Risk | Control | Tested |
|---|---|---|
| Prompt injection in uploaded documents | Extraction prompt declares document content untrusted data; output must match a strict Pydantic schema; human verification required before anything counts | ✅ prompt clause present; schema violations rejected |
| Prompt injection in retrieved snippets | Snippets wrapped in `<document>` fences with `<`/`>` neutralised | ✅ |
| Model queries other businesses | Plan schema has no business field; backend re-validates the plan and scopes every query by session | ✅ malicious plan fields stripped |
| Invented figures | Numbers computed by MongoDB; grounding check rejects any amount not in the facts; template fallback | ✅ four ungrounded-answer cases |
| Invented invoice values | Missing → null; rule parser never derives totals; confidence lowered by checksum/arithmetic checks | ✅ |
| Over-trust of GST results | Responses carry a disclaimer: GSTINs are not verified against the GST portal | ✅ |

The automated tests never call Gemini. It was checked by hand on 2026-12-28 (see `../STATUS.md`).

## 8. HTTP hardening
`helmet` defaults (Swagger UI at `/api/docs` has CSP relaxed for its own assets), `x-powered-by` disabled,
CORS restricted to `CORS_ORIGINS` (requests without an `Origin` header, e.g. curl, are allowed — auth still applies),
global and per-route rate limits, daily AI reading limits per business and for the whole app (`aiLimitService.js`), `TRUST_PROXY` for correct client IPs behind Render's proxy.

## 9. Secrets management
- Real `.env` files are git-ignored; only `.env.example` templates with empty values are committed.
- Repository scans on 2026-12-10 found no API keys, private keys, connection strings with credentials or
  `.env` files in git (see `DEVELOPMENT_LOG.md`).
- Test code uses obviously fake values (`test-key`, `test-secret-…`) against in-memory databases only.
- `create-admin` reads credentials from environment variables.
- In development, when SMTP is not configured, password-reset links are written to the server log (never in production).

## 10. Known gaps and open items
| Item | Status |
|---|---|
| Frontend app CSP | Token storage is decided (memory + sessionStorage, never localStorage — see [AUTHENTICATION.md](AUTHENTICATION.md)); a token in JavaScript-readable storage can still be stolen by XSS, so a Content-Security-Policy should be set by the hosting at deployment. httpOnly cookies would remove that risk but need backend changes (future option). |
| No MFA, no per-account lockout (only IP rate limiting) | Not implemented |
| No malware scanning of uploads | Not implemented; files are never executed or served from a public origin |
| `/api/docs` and `/api/openapi.json` are public | Contain the API description only, no data; can be disabled in production if preferred |
| Dependency vulnerability audit | 2026-12-28: `npm audit` 0 issues in backend and frontend (nodemon's `minimatch` is forced to a fixed version in `backend/package.json`). AI service: `pillow` 13.0.0 has CVE-2026-137940 and **no fixed release exists yet**; the flaw is in `ImageMath`, which this app does not use. Update to 13.1.0 when it is published |
| Real-provider security behaviour (Cloudinary private assets, Atlas network access, SMTP TLS) | Atlas is in use; Cloudinary and SMTP are untested until accounts exist |
| In-process jobs | Interrupted processing is recovered after `PROCESSING_STALE_MS` (fixed; see `ARCHITECTURE.md` §3.5); recovery is a system job that writes notifications only to each invoice's own business |
| Dev default `JWT_SECRET` | Used only when `NODE_ENV` is not production; production refuses to start without a strong secret |

## Reporting
This is a portfolio project. Report issues privately to the repository owner rather than in a public issue.
