/** Forgot-password and reset-password screens (fake backend: test/fakeBackend.js). */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { installFakeBackend, DEMO, RESET_TOKEN } from '../test/fakeBackend';
import { renderApp } from '../test/renderApp';
import { setToken, reloadTokenFromStorage } from './tokenStorage';
import { getBackendHealth } from '../api/system';

vi.mock('../api/system', () => ({ getBackendHealth: vi.fn() }));

let backend;
beforeEach(() => {
  backend = installFakeBackend();
  vi.mocked(getBackendHealth).mockResolvedValue({ status: 'ok', db: 'connected' });
});

const field = (label) => screen.getByLabelText(label, { selector: 'input' });
const resetUrl = (token = RESET_TOKEN, extra = '') => `/reset-password?token=${token}&email=${encodeURIComponent(DEMO.user.email)}${extra}`;

describe('forgot password', () => {
  test('the sign-in page links to it, and it sends the email to the backend', async () => {
    const { user, router } = renderApp('/login');
    await user.click(await screen.findByRole('link', { name: 'Forgot password?' }));
    expect(router.state.location.pathname).toBe('/forgot-password');

    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(screen.getByText('Email is required')).toBeInTheDocument();
    expect(backend.calls('POST /auth/forgot-password')).toHaveLength(0);

    await user.type(field('Email'), ' asha@example.com ');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText(/a reset link is on its way/)).toBeInTheDocument();
    expect(backend.calls('POST /auth/forgot-password')[0].body).toEqual({ email: 'asha@example.com' });
  });

  test('says so when the server cannot send email, without hinting whether the account exists', async () => {
    backend.on('POST /auth/forgot-password', () => ({ status: 200, data: { sent: false, reason: 'EMAIL_NOT_CONFIGURED' } }));
    const { user } = renderApp('/forgot-password');
    await user.type(await screen.findByLabelText('Email', { selector: 'input' }), 'asha@example.com');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Email is not set up on this server/);
    expect(alert).not.toHaveTextContent(/asha@example.com|account/);
    expect(screen.queryByText(/on its way/)).not.toBeInTheDocument();
  });

  test('a network failure is shown as an error', async () => {
    backend.on('POST /auth/forgot-password', () => 'NETWORK_ERROR');
    const { user } = renderApp('/forgot-password');
    await user.type(await screen.findByLabelText('Email', { selector: 'input' }), 'asha@example.com');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach the server');
  });
});

describe('reset password (the emailed link)', () => {
  test('sets the new password, removes the token from the address bar, and the new password works', async () => {
    const { user, router } = renderApp(resetUrl());
    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument();
    expect(router.state.location.search).toBe(''); // token no longer in the URL / history
    expect(screen.getByText(DEMO.user.email)).toBeInTheDocument();

    await user.type(field('New password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Save password' }));
    expect(screen.getByText('Password must be at least 8 characters')).toBeInTheDocument();

    await user.clear(field('New password'));
    await user.type(field('New password'), 'N3wpassword');
    await user.type(field('Confirm new password'), 'N3wpassword');
    await user.click(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findByText(/Your password has been set/)).toBeInTheDocument();
    expect(backend.calls('POST /auth/reset-password')[0].body).toEqual({ email: DEMO.user.email, token: RESET_TOKEN, password: 'N3wpassword' });

    await user.click(screen.getByRole('link', { name: 'Sign in' }));
    await user.type(field('Email'), DEMO.user.email);
    await user.type(field('Password'), 'N3wpassword');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
  });

  test('an expired or wrong token shows the backend message and a way to get a new link', async () => {
    const { user } = renderApp(resetUrl('b'.repeat(64)));
    await user.type(await screen.findByLabelText('New password', { selector: 'input' }), 'N3wpassword');
    await user.type(field('Confirm new password'), 'N3wpassword');
    await user.click(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Reset link is invalid or has expired');
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password');
  });

  test('a damaged link is explained without calling the backend', async () => {
    renderApp('/reset-password?token=abc');
    expect(await screen.findByText(/This link is incomplete or damaged/)).toBeInTheDocument();
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument();
    expect(backend.calls('POST /auth/reset-password')).toHaveLength(0);
  });

  test('a team invite link says "Set your password"', async () => {
    renderApp(resetUrl(RESET_TOKEN, '&invite=1'));
    expect(await screen.findByRole('heading', { name: 'Set your password' })).toBeInTheDocument();
  });

  test('the link also works while someone is signed in in this tab, and signs them out after the reset', async () => {
    setToken(backend.issueTokenFor());
    reloadTokenFromStorage();
    const { user } = renderApp(resetUrl());
    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument();
    await user.type(field('New password'), 'N3wpassword');
    await user.type(field('Confirm new password'), 'N3wpassword');
    await user.click(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findByText(/Your password has been set/)).toBeInTheDocument();
    expect(window.sessionStorage.length).toBe(0);
    expect(backend.calls('POST /auth/logout')).toHaveLength(1);
  });
});
