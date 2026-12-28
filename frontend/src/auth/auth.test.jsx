/**
 * Authentication behaviour. The backend is the MOCKED fake in test/fakeBackend.js (Axios adapter);
 * interceptors, token storage, provider, route guards and pages are the real code.
 * Real-backend checks are done separately in a real browser (docs/TESTING.md).
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor, cleanup } from '@testing-library/react';
import { installFakeBackend, DEMO } from '../test/fakeBackend';
import { renderApp, renderSignedIn } from '../test/renderApp';
import { api } from '../api/client';
import { TOKEN_KEY, getToken, setToken, clearToken, reloadTokenFromStorage } from './tokenStorage';
import { safeRedirectPath } from './redirect';
import { getBackendHealth } from '../api/system';

vi.mock('../api/system', () => ({ getBackendHealth: vi.fn() }));

let backend;
beforeEach(() => {
  backend = installFakeBackend();
  vi.mocked(getBackendHealth).mockResolvedValue({ status: 'ok', db: 'connected' });
});

const field = (label) => screen.getByLabelText(label, { selector: 'input' });
const stored = () => window.sessionStorage.getItem(TOKEN_KEY);

async function fillLogin(user, email, password) {
  await user.type(field('Email'), email);
  await user.type(field('Password'), password);
}

describe('protected and public routes', () => {
  test('a signed-out user opening a protected page is sent to /login, then back to that page after signing in', async () => {
    const { router, user } = renderApp('/invoices?status=failed');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(screen.getByText('Please sign in to continue.')).toBeInTheDocument();
    expect(backend.calls('GET /auth/me')).toHaveLength(0); // no token → no session check

    await fillLogin(user, DEMO.user.email, DEMO.password);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Invoices' })).toBeInTheDocument();
    expect(router.state.location.pathname + router.state.location.search).toBe('/invoices?status=failed');
  });

  test('every protected section redirects when signed out', async () => {
    for (const path of ['/', '/vendors', '/settings', '/unknown-page']) {
      const { router } = renderApp(path);
      await screen.findByRole('heading', { name: 'Sign in' });
      expect(router.state.location.pathname).toBe('/login');
      cleanup();
    }
  });

  test('a signed-in user opening /login or /register is redirected to the app', async () => {
    const { router } = await renderSignedIn(backend, '/login');
    expect(router.state.location.pathname).toBe('/');
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
  });

  test('the login ↔ register links work for signed-out users', async () => {
    const { router, user } = renderApp('/login');
    await user.click(await screen.findByRole('link', { name: 'Create a business account' }));
    expect(router.state.location.pathname).toBe('/register');
    await user.click(screen.getByRole('link', { name: 'Sign in' }));
    expect(router.state.location.pathname).toBe('/login');
  });

  test('redirect targets are limited to in-app paths and never loop back to login', () => {
    expect(safeRedirectPath({ pathname: '/payments', search: '?page=2' })).toBe('/payments?page=2');
    expect(safeRedirectPath({ pathname: '//evil.example.com' })).toBe('/');
    expect(safeRedirectPath({ pathname: 'https://evil.example.com' })).toBe('/');
    expect(safeRedirectPath({ pathname: '/login' })).toBe('/');
    expect(safeRedirectPath({ pathname: '/register', search: '?x=1' })).toBe('/');
    expect(safeRedirectPath(undefined)).toBe('/');
  });
});

describe('login', () => {
  test('successful login stores the token in memory + sessionStorage (never localStorage) and shows the real user', async () => {
    const { router, user } = renderApp('/login');
    await fillLogin(user, '  Asha@Example.com ', DEMO.password);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByTestId('account-name')).toHaveTextContent('Asha Rao');
    expect(screen.getByText('Asha Stores · Owner')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');

    const [call] = backend.calls('POST /auth/login');
    expect(call.body).toEqual({ email: 'Asha@Example.com', password: DEMO.password }); // exactly the contract's fields
    expect(call.headers.Authorization).toBeUndefined(); // login itself is sent without a token
    expect(getToken()).toMatch(/^fake\.jwt\./);
    expect(stored()).toBe(getToken());
    expect(window.localStorage.length).toBe(0);
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain(DEMO.password);
  });

  test('wrong credentials show the backend message, keep the user signed out and store nothing', async () => {
    const { router, user } = renderApp('/login');
    await fillLogin(user, DEMO.user.email, 'wrongpass1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(router.state.location.pathname).toBe('/login');
    expect(getToken()).toBeNull();
    expect(stored()).toBeNull();
    expect(field('Password')).toHaveFocus();
    // A 401 from the login form is NOT treated as an "expired session".
    expect(screen.queryByText(/session has expired/)).not.toBeInTheDocument();
  });

  test('client-side validation runs before any request and focuses the first problem', async () => {
    const { user } = renderApp('/login');
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Email is required')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(field('Email')).toHaveFocus();
    expect(field('Email')).toHaveAttribute('aria-invalid', 'true');

    await user.type(field('Email'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(backend.calls('POST /auth/login')).toHaveLength(0);
  });

  test('shows a loading state while the request is in flight', async () => {
    let finish;
    backend.on('POST /auth/login', () => new Promise((resolve) => { finish = resolve; }));
    const { user } = renderApp('/login');
    await fillLogin(user, DEMO.user.email, DEMO.password);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    const busy = screen.getByRole('button', { name: /Signing in/ });
    expect(busy).toBeDisabled();
    expect(field('Email')).toBeDisabled();
    finish({ status: 200, data: { token: 'fake.jwt.slow', user: DEMO.user, business: DEMO.business } });
    expect(await screen.findByTestId('account-name')).toHaveTextContent('Asha Rao');
  });

  test('rate limiting and an unreachable server produce clear messages', async () => {
    backend.on('POST /auth/login', () => ({ status: 429, data: { error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts, please try again later' } } }));
    const { user } = renderApp('/login');
    await fillLogin(user, DEMO.user.email, DEMO.password);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many authentication attempts');

    backend.on('POST /auth/login', () => 'NETWORK_ERROR');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Cannot reach the server'));
    expect(getToken()).toBeNull();
  });

  test('the show/hide control reveals and hides the password', async () => {
    const { user } = renderApp('/login');
    const input = await screen.findByLabelText('Password', { selector: 'input' });
    expect(input).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(input).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(input).toHaveAttribute('type', 'password');
  });
});

describe('registration', () => {
  async function fillRegister(user, overrides = {}) {
    const v = { name: 'Ravi Kumar', email: 'ravi@example.com', password: 'Str0ngpass', confirm: 'Str0ngpass', business: 'Kumar Traders', gstin: '', ...overrides };
    await user.type(field('Your name'), v.name);
    await user.type(field('Email'), v.email);
    await user.type(field('Password'), v.password);
    await user.type(field('Confirm password'), v.confirm);
    await user.type(field('Business name'), v.business);
    if (v.gstin) await user.type(field('GSTIN (optional)'), v.gstin);
  }

  test('successful registration sends only the backend fields and signs the new owner in', async () => {
    const { router, user } = renderApp('/register');
    await screen.findByRole('heading', { name: 'Create your business account' });
    await fillRegister(user, { gstin: '27aapfu0939f1zv' });
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByTestId('account-name')).toHaveTextContent('Ravi Kumar');
    expect(screen.getByText('Kumar Traders · Owner')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
    const [call] = backend.calls('POST /auth/register');
    expect(call.body).toEqual({ name: 'Ravi Kumar', email: 'ravi@example.com', password: 'Str0ngpass', businessName: 'Kumar Traders', gstin: '27AAPFU0939F1ZV' });
    expect(stored()).toBe(getToken());
    expect(window.localStorage.length).toBe(0);
  });

  test('an empty GSTIN is not sent at all', async () => {
    const { user } = renderApp('/register');
    await screen.findByRole('heading', { name: 'Create your business account' });
    await fillRegister(user);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await screen.findByTestId('account-name');
    expect(backend.calls('POST /auth/register')[0].body).not.toHaveProperty('gstin');
  });

  test('client-side rules match the backend (password strength, confirmation, business name)', async () => {
    const { user } = renderApp('/register');
    await screen.findByRole('heading', { name: 'Create your business account' });
    await fillRegister(user, { password: 'onlyletters', confirm: 'different1', business: 'A', gstin: '1234' });
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(screen.getByText('Password must contain a number')).toBeInTheDocument();
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
    expect(screen.getByText('Business name must be at least 2 characters')).toBeInTheDocument();
    expect(screen.getByText(/GSTIN must be 15 characters/)).toBeInTheDocument();
    expect(field('Password')).toHaveFocus();
    expect(backend.calls('POST /auth/register')).toHaveLength(0);
  });

  test('a GSTIN with a state code that does not exist is refused before sending', async () => {
    const { user } = renderApp('/register');
    await screen.findByRole('heading', { name: 'Create your business account' });
    await fillRegister(user, { gstin: '45AAPFU0939F1ZV' });
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('GSTIN state code 45 does not exist')).toBeInTheDocument();
    expect(backend.calls('POST /auth/register')).toHaveLength(0);
  });

  test('backend validation errors are shown under the matching field', async () => {
    backend.on('POST /auth/register', () => ({
      status: 400,
      data: { error: { code: 'VALIDATION_ERROR', message: 'Request validation failed', details: [{ path: 'body.gstin', message: 'Invalid GSTIN (format or checksum)' }] } },
    }));
    const { user } = renderApp('/register');
    await screen.findByRole('heading', { name: 'Create your business account' });
    await fillRegister(user, { gstin: '27AAPFU0939F1ZX' }); // right shape, wrong checksum: only the backend knows
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('Invalid GSTIN (format or checksum)')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Please correct the highlighted fields.');
    expect(field('GSTIN (optional)')).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() => expect(field('GSTIN (optional)')).toHaveFocus());
    expect(getToken()).toBeNull();
  });

  test('an already-registered email (409) is reported on the email field', async () => {
    const { user } = renderApp('/register');
    await screen.findByRole('heading', { name: 'Create your business account' });
    await fillRegister(user, { email: DEMO.user.email });
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('An account with this email already exists');
    expect(field('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(getToken()).toBeNull();
  });
});

describe('session restore after a refresh', () => {
  test('a token saved in sessionStorage is verified with GET /auth/me before the app is shown', async () => {
    let answer;
    backend.on('GET /auth/me', () => new Promise((resolve) => { answer = () => resolve({ status: 200, data: { user: DEMO.user, business: DEMO.business } }); }));
    window.sessionStorage.setItem(TOKEN_KEY, backend.issueTokenFor());
    reloadTokenFromStorage(); // what happens when the page loads again
    renderApp('/payments');

    expect(screen.getByRole('status')).toHaveTextContent('Checking your session…');
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument();
    await waitFor(() => expect(backend.calls('GET /auth/me')).toHaveLength(1));
    expect(backend.calls('GET /auth/me')[0].headers.Authorization).toBe(`Bearer ${stored()}`);

    answer();
    expect(await screen.findByRole('heading', { level: 1, name: 'Payments' })).toBeInTheDocument();
    expect(screen.getByTestId('account-name')).toHaveTextContent('Asha Rao');
  });

  test('an expired or revoked token is cleared and the user is asked to sign in again', async () => {
    const token = backend.issueTokenFor();
    backend.revokeAll(); // e.g. logged out on another device
    window.sessionStorage.setItem(TOKEN_KEY, token);
    reloadTokenFromStorage();
    const { router } = renderApp('/vendors');

    expect(await screen.findByText('Your session has expired. Please sign in again.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(getToken()).toBeNull();
    expect(stored()).toBeNull();
  });

  test('if the backend is unreachable the user is NOT shown the app; "Try again" recovers', async () => {
    backend.on('GET /auth/me', () => 'NETWORK_ERROR');
    window.sessionStorage.setItem(TOKEN_KEY, backend.issueTokenFor());
    reloadTokenFromStorage();
    const { user } = renderApp('/');

    expect(await screen.findByRole('heading', { name: "We couldn't confirm your session" })).toBeInTheDocument();
    expect(screen.getByText(/The server is not responding right now\./)).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument();
    expect(stored()).not.toBeNull(); // the token may still be valid, so it is kept for the retry

    backend.reset('GET /auth/me');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('account-name')).toHaveTextContent('Asha Rao');
  });

  test('"Sign out" on the unreachable-server screen clears the token', async () => {
    backend.on('GET /auth/me', () => ({ status: 503, data: { error: { code: 'SERVICE_UNAVAILABLE', message: 'Service unavailable' } } }));
    window.sessionStorage.setItem(TOKEN_KEY, backend.issueTokenFor());
    reloadTokenFromStorage();
    const { router, user } = renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(stored()).toBeNull();
  });
});

describe('logout and rejected tokens', () => {
  test('Log out revokes the token on the server, clears both copies and returns to /login', async () => {
    const { router, user } = await renderSignedIn(backend, '/invoices');
    const token = getToken();
    await user.click(screen.getByRole('button', { name: 'Log out' }));

    expect(await screen.findByText('You have signed out.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(backend.calls('POST /auth/logout')[0].headers.Authorization).toBe(`Bearer ${token}`);
    expect(getToken()).toBeNull();
    expect(stored()).toBeNull();
    expect(window.localStorage.length).toBe(0);

    // The old token was revoked on the (fake) server, and protected pages redirect again.
    expect((await api.get('/auth/me', { headers: { Authorization: `Bearer ${token}` } }).catch((e) => e.response)).status).toBe(401);
    await router.navigate('/payments');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });

  test('logout still clears the local session when the backend cannot be reached', async () => {
    const { router, user } = await renderSignedIn(backend, '/');
    backend.on('POST /auth/logout', () => 'NETWORK_ERROR');
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(stored()).toBeNull();
  });

  test('a 401 on any authenticated request ends the session and shows why', async () => {
    const { router } = await renderSignedIn(backend, '/invoices');
    backend.on('GET /invoices', () => ({ status: 401, data: { error: { code: 'UNAUTHORIZED', message: 'Session has been revoked; please log in again' } } }));

    await expect(api.get('/invoices')).rejects.toMatchObject({ response: { status: 401 } });

    expect(await screen.findByText('Your session has expired or was ended. Please sign in again.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(stored()).toBeNull();
  });

  test('a 401 for a request that did not carry the CURRENT token does not end the session', async () => {
    await renderSignedIn(backend, '/');
    backend.on('GET /old', () => ({ status: 401, data: { error: { code: 'UNAUTHORIZED', message: 'Invalid or expired token' } } }));
    // e.g. a slow request sent with a previous session's token, answered after a new sign-in
    await expect(api.get('/old', { headers: { Authorization: 'Bearer previous.session.token' } })).rejects.toBeTruthy();
    // and a public request without any token (like a wrong password on the login form)
    await expect(api.get('/old', { skipAuth: true })).rejects.toBeTruthy();

    expect(screen.getByTestId('account-name')).toHaveTextContent('Asha Rao');
    expect(screen.queryByText(/session has expired/)).not.toBeInTheDocument();
    expect(stored()).not.toBeNull();
  });

  test('other errors (403, 500) do not sign the user out', async () => {
    await renderSignedIn(backend, '/');
    backend.on('GET /invoices', () => ({ status: 403, data: { error: { code: 'FORBIDDEN', message: 'No' } } }));
    await expect(api.get('/invoices')).rejects.toBeTruthy();
    backend.on('GET /invoices', () => ({ status: 500, data: {} }));
    await expect(api.get('/invoices')).rejects.toBeTruthy();
    expect(screen.getByTestId('account-name')).toBeInTheDocument();
    expect(stored()).not.toBeNull();
  });

  test('the account area shows the user from the backend and the Log out button is labelled', async () => {
    await renderSignedIn(backend, '/');
    const header = screen.getByRole('banner');
    expect(within(header).getByTestId('account-name')).toHaveTextContent('Asha Rao');
    expect(within(header).getByText('Asha Stores · Owner')).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'Log out' })).toBeEnabled();
  });
});

describe('tokenStorage', () => {
  test('writes to memory and sessionStorage only; clear removes both; reload restores from sessionStorage', () => {
    setToken('abc');
    expect(getToken()).toBe('abc');
    expect(stored()).toBe('abc');
    expect(window.localStorage.length).toBe(0);

    window.sessionStorage.setItem(TOKEN_KEY, 'from-refresh');
    expect(reloadTokenFromStorage()).toBe('from-refresh');

    clearToken();
    expect(getToken()).toBeNull();
    expect(stored()).toBeNull();
  });

  test('the token is only attached to requests while signed in', async () => {
    backend.on('GET /ping', () => ({ status: 200, data: {} }));
    await api.get('/ping');
    setToken('t-123');
    await api.get('/ping');
    clearToken();
    await api.get('/ping');
    expect(backend.calls('GET /ping').map((c) => c.headers.Authorization)).toEqual([undefined, 'Bearer t-123', undefined]);
  });
});
