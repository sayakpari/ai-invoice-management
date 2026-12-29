/** "Try the demo" on the sign-in page and the limits shown to demo visitors (MOCKED backend). */
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen } from '@testing-library/react';
import { installFakeBackend, DEMO } from '../test/fakeBackend';
import { renderApp, renderSignedIn } from '../test/renderApp';
import { DEMO_LOGIN, DEMO_NOTE, isDemoUser } from '../config/demo';
import { getBackendHealth } from '../api/system';

vi.mock('../api/system', () => ({ getBackendHealth: vi.fn() }));

const realPassword = DEMO_LOGIN.password;
const demoUser = { ...DEMO.user, name: 'Arjun Demo', email: DEMO_LOGIN.email, role: 'accountant' };
let backend;
beforeEach(() => {
  backend = installFakeBackend();
  vi.mocked(getBackendHealth).mockResolvedValue({ status: 'ok', db: 'connected' });
  DEMO_LOGIN.password = 'Test-only-1';
});
afterEach(() => { DEMO_LOGIN.password = realPassword; });

describe('try the demo', () => {
  test('signs in as the demo accountant and shows the note before and after', async () => {
    backend.on('POST /auth/login', () => ({ status: 200, data: { token: 'fake.jwt.demo', user: demoUser, business: DEMO.business } }));
    const { router, user } = renderApp('/login');
    const button = await screen.findByRole('button', { name: 'Try the demo' });
    expect(button).toHaveAccessibleDescription(DEMO_NOTE);
    await user.click(button);
    expect(await screen.findByTestId('account-name')).toHaveTextContent('Arjun Demo');
    expect(router.state.location.pathname).toBe('/');
    expect(backend.calls('POST /auth/login')[0].body).toEqual({ email: 'accountant@demo.invalid', password: 'Test-only-1' });
    expect(screen.getByText(DEMO_NOTE)).toBeInTheDocument();
  });

  test('if the demo account does not exist, says so and leaves the form usable', async () => {
    const { user } = renderApp('/login'); // the fake backend answers 401
    await user.click(await screen.findByRole('button', { name: 'Try the demo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The demo is not available right now.');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Try the demo' })).toBeEnabled();
  });

  test('no button without a demo password', async () => {
    DEMO_LOGIN.password = '';
    renderApp('/login');
    await screen.findByRole('button', { name: 'Sign in' });
    expect(screen.queryByRole('button', { name: 'Try the demo' })).not.toBeInTheDocument();
  });

  test('ordinary users see no demo note', async () => {
    await renderSignedIn(backend, '/');
    expect(screen.queryByText(DEMO_NOTE)).not.toBeInTheDocument();
    expect(isDemoUser(DEMO.user)).toBe(false);
    expect(isDemoUser(null)).toBe(false);
  });

  test('settings: no account, password or invite forms for a demo visitor', async () => {
    backend.setUser({ email: DEMO_LOGIN.email, role: 'accountant' });
    backend.on('GET /business/team', () => ({ status: 200, data: { items: [] } }));
    await renderSignedIn(backend, '/settings');
    expect(await screen.findByText(/shared demo account/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Change password' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'My account' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Invite' })).not.toBeInTheDocument();
  });
});
