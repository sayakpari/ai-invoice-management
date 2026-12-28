# Authentication design (frontend ↔ backend)

Status (2026-12-10): implemented in the frontend (milestone 2); backend unchanged. Verified with 28 mocked-backend
tests and a 20-step real-browser check against the real backend — see [TESTING.md](TESTING.md).

## 1. Backend contract (as implemented — not redesigned)
Source: `backend/src/routes/index.js`, `controllers/authController.js`, `services/authService.js`,
`middleware/auth.js`, `validators/schemas.js` + `validators/common.js`, `models/User.js`. Also in [openapi.yaml](openapi.yaml).

| Endpoint | Body | Success | Errors |
|---|---|---|---|
| `POST /api/auth/register` | `name` (1–120), `email`, `password` (8–128, ≥1 letter, ≥1 digit), `businessName` (2–200), `gstin` (optional; format + checksum) — unknown fields rejected | `201 {token, user, business}` | 400 `VALIDATION_ERROR` with `details[{path:'body.<field>', message}]`, 409 email taken, 429 |
| `POST /api/auth/login` | `email`, `password` (non-empty, ≤128) | `200 {token, user, business}` | 401 "Invalid email or password" (same for unknown email), 401 disabled account, 429 |
| `POST /api/auth/forgot-password` | `email` | `200 {sent: true}`, or `{sent: false, reason: 'EMAIL_NOT_CONFIGURED'}` when the server cannot send email; the same for every address | 400, 429 |
| `GET /api/auth/me` | — (Bearer token) | `200 {user, business}` | 401 |
| `POST /api/auth/logout` | — (Bearer token) | `200 {loggedOut: true}` | 401 |

- `user` = `{id, name, email, role, businessId, isActive, notificationPrefs, lastLoginAt, createdAt}`; never the password hash.
- `business` = `{id, name, gstin}` or `null` (platform `admin` users have no business).
- Registration always creates a **new business with the caller as `owner`**. Roles are `owner`, `accountant`, `admin`;
  accountants join by invitation (not part of this milestone). The form therefore offers no role choice.
- Token: JWT HS256 `{sub: userId, tv: tokenVersion}`, lifetime `JWT_EXPIRES_IN` (default **1 day**). **No refresh token**:
  after expiry the user signs in again.
- On every request the backend reloads the user and compares `tv` with the database, so **logout, password
  change/reset and deactivation revoke all of a user's tokens immediately**.
- `POST /auth/logout` is "log out everywhere": it revokes every token of the user, on every device.
- Auth endpoints are rate-limited (`AUTH_RATE_LIMIT_MAX`, default 30 per 15 minutes) → 429 `RATE_LIMITED`.

No backend gap blocked this milestone; no backend code was changed.

## 2. Frontend structure
| File | Responsibility |
|---|---|
| `src/auth/tokenStorage.js` | The only code that touches the token: memory variable + `sessionStorage` key `aii.accessToken`; `expireSession` / `onSessionExpired` |
| `src/api/client.js` | Request interceptor adds `Authorization: Bearer …`; response interceptor ends the session on a 401 **for a request that carried the current token** |
| `src/api/auth.js` | `register`, `login`, `getMe`, `logout` — exactly the contract above (`skipAuth` on login/register) |
| `src/auth/AuthProvider.jsx` | State `loading / authenticated / unauthenticated / unverified`, `user`, `business`, `notice`; actions `login`, `register`, `logout`, `retry` |
| `src/auth/useAuth.js` | Hook to read that context |
| `src/auth/RouteGuards.jsx` | `RequireAuth` (protected pages) and `PublicOnlyRoute` (`/login`, `/register`) |
| `src/auth/redirect.js` | Safe "return to where you were going" path (in-app only, never `/login`/`/register`) |
| `src/auth/validation.js` | Client-side copies of the backend's field rules |
| `src/pages/auth/LoginPage.jsx`, `RegisterPage.jsx`, `src/layouts/AuthLayout.jsx` | The screens |
| `src/components/layout/AccountMenu.jsx` | Name, business and role from the backend; Log out |

## 3. Flows
**Login / register.** Form → client validation → `POST /api/auth/login|register` (no token attached) →
`setToken(token)` (memory + sessionStorage) → state `authenticated` with the returned `user`/`business` →
`PublicOnlyRoute` redirects to the remembered page (`location.state.from`) or `/`.
Errors: backend `details` are shown under the matching field; 409 under Email; other messages in an alert.

**Opening a protected page while signed out.** `RequireAuth` → `<Navigate to="/login" state={{from}}>`.
`/login` is outside `RequireAuth`, so there is no redirect loop; `safeRedirectPath` refuses `/login`, `/register`,
`//host` and absolute URLs.

**Refresh.** `tokenStorage` reads sessionStorage when the app loads → `AuthProvider` starts in `loading`
("Checking your session…") → `GET /api/auth/me`:
- 200 → `authenticated` (user data comes from the backend, not from storage — only the token is stored);
- 401 → token cleared, `unauthenticated`, notice "Your session has expired…";
- no response / 5xx → `unverified`: the app is **not** shown; "Try again" or "Sign out". The token is kept because it
  may still be valid.

**Token rejected later.** Any request that carried the current token and gets 401 → `expireSession()` clears it →
provider becomes `unauthenticated` → `RequireAuth` redirects to `/login` with an explanation. A 401 on login itself
(wrong password) or on a request sent with an older token does not end the current session. 403/5xx never sign out.

**Logout.** `POST /api/auth/logout` (revokes the token server-side, best effort) → token removed from memory and
sessionStorage even if that call fails → `/login` with "You have signed out."

## 4. Token storage decision: memory + sessionStorage
| Option | Survives refresh | Readable by page JavaScript (XSS) | Notes |
|---|---|---|---|
| Memory only | ✗ | only while the page is open | Every refresh logs out |
| **Memory + sessionStorage (chosen)** | ✓ (same tab) | ✓ | Cleared when the tab closes; not shared between tabs |
| localStorage | ✓ (forever) | ✓ | Shared by all tabs, survives browser restarts — **not used** |
| httpOnly cookie | ✓ | ✗ | Needs backend changes (cookie issuing, CSRF protection, CORS credentials) — out of scope |

**Known limitation — XSS.** Any script that runs on the page (for example through an XSS bug or a malicious
dependency) can read sessionStorage and steal the token, and could use it until it expires. Mitigations in place:
React escapes rendered text by default, no `dangerouslySetInnerHTML` is used, the token expires after 1 day,
logout revokes it on the server, and passwords are never stored. Not yet in place: a Content-Security-Policy for
the frontend (to be set by the hosting in the deployment phase). Moving to httpOnly cookies would remove token
theft by XSS but needs the backend changes listed above; it is recorded as a possible future improvement.

Other limitations: each tab has its own session (signing in in one tab does not sign in another); logging out
ends the user's sessions on all devices (backend behaviour); no refresh token, so a session lasts at most
`JWT_EXPIRES_IN`.
