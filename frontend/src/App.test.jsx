import { describe, test, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import { NAV_ITEMS } from './config/navigation';
import { getBackendHealth } from './api/system';
import { installFakeBackend } from './test/fakeBackend';
import { renderSignedIn } from './test/renderApp';

// Tests must not depend on a running backend, so the /health call is replaced by a test double
// and the auth endpoints by the fake backend in test/fakeBackend.js (MOCKED — not the real server).
// The real backend is exercised separately in a real browser — see docs/TESTING.md.
vi.mock('./api/system', () => ({ getBackendHealth: vi.fn() }));

let backend;
/** These shell tests run as a signed-in user (session restored from sessionStorage). */
const renderAt = (path = '/') => renderSignedIn(backend, path);

const desktopNav = () => screen.getByRole('navigation', { name: 'Main navigation' });

beforeEach(() => {
  backend = installFakeBackend();
  vi.mocked(getBackendHealth).mockReset();
  vi.mocked(getBackendHealth).mockResolvedValue({ status: 'ok', db: 'connected' });
});

describe('application shell', () => {
  test('renders the sidebar with every section and marks the current one', async () => {
    await renderAt('/');
    const links = within(desktopNav()).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(NAV_ITEMS.map((i) => i.label));
    expect(within(desktopNav()).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    await screen.findByText('Server online');
  });

  test('clicking a sidebar link changes the page, URL and active item', async () => {
    const { router, user } = await renderAt('/');
    await user.click(within(desktopNav()).getByRole('link', { name: 'Invoices' }));
    expect(router.state.location.pathname).toBe('/invoices');
    expect(screen.getByRole('heading', { level: 1, name: 'Invoices' })).toBeInTheDocument();
    expect(within(desktopNav()).getByRole('link', { name: 'Invoices' })).toHaveAttribute('aria-current', 'page');
    expect(within(desktopNav()).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
    await screen.findByText('Server online');
  });

  // Replaces the old "unbuilt sections say so honestly" test: no placeholder screens are left, so
  // every section in the navigation must open its real screen (its own heading, no "not built" text).
  test.each(NAV_ITEMS.map((i) => [i.path, i.label]))('%s opens its real screen, not a placeholder', async (path, label) => {
    await renderAt(path);
    expect(screen.getByRole('heading', { level: 1, name: label })).toBeInTheDocument();
    expect(screen.queryByText(/not built yet/i)).not.toBeInTheDocument();
    await screen.findByText('Server online');
  });

  test('an unknown URL shows the not-found page with a working link back', async () => {
    const { router, user } = await renderAt('/does-not-exist');
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Go to dashboard' }));
    expect(router.state.location.pathname).toBe('/');
    await screen.findByText('Server online');
  });
});

describe('mobile navigation', () => {
  test('opens from the menu button, focuses the close button and closes with Escape', async () => {
    const { user } = await renderAt('/');
    const menuButton = screen.getByRole('button', { name: 'Open navigation menu' });
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(menuButton);
    expect(screen.getByRole('dialog', { name: 'Navigation menu' })).toBeInTheDocument();
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Close navigation menu' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await screen.findByText('Server online');
  });

  test('choosing a link navigates and closes the menu; the backdrop and X button also close it', async () => {
    const { router, user } = await renderAt('/');
    await user.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('link', { name: 'Vendors' }));
    expect(router.state.location.pathname).toBe('/vendors');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    await user.click(screen.getByTestId('mobile-nav-backdrop'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    await user.click(screen.getByRole('button', { name: 'Close navigation menu' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await screen.findByText('Server online');
  });
});

describe('keyboard and screen-reader access', () => {
  test('first Tab reaches "Skip to content", which targets a focusable <main>', async () => {
    const { user } = await renderAt('/');
    await user.tab();
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip).toHaveFocus();
    expect(skip).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    expect(screen.getByRole('main')).toHaveAttribute('tabindex', '-1');
    await screen.findByText('Server online');
  });

  test('sidebar links are reachable with Tab in order and Enter opens them', async () => {
    const { router, user } = await renderAt('/');
    await user.tab(); // skip link
    for (const item of NAV_ITEMS) {
      await user.tab();
      expect(within(desktopNav()).getByRole('link', { name: item.label })).toHaveFocus();
    }
    // Focus is now on the last link (Settings): activate it with the keyboard.
    await user.keyboard('{Enter}');
    expect(router.state.location.pathname).toBe('/settings');
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    await screen.findByText('Server online');
  });

  test('every button has an accessible name (icon-only buttons use aria-label)', async () => {
    const { user } = await renderAt('/');
    await screen.findByText('Server online');
    await user.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    for (const b of screen.getAllByRole('button')) {
      expect(b).toHaveAccessibleName();
    }
  });

  test('mobile drawer traps Tab inside itself', async () => {
    const { user } = await renderAt('/');
    await user.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    const dialog = screen.getByRole('dialog');
    const close = within(dialog).getByRole('button', { name: 'Close navigation menu' });
    const lastLink = within(dialog).getByRole('link', { name: NAV_ITEMS.at(-1).label });
    expect(close).toHaveFocus();

    await user.tab({ shift: true }); // backwards from the first element wraps to the last
    expect(lastLink).toHaveFocus();
    await user.tab(); // forwards from the last element wraps to the first
    expect(close).toHaveFocus();
    await screen.findByText('Server online');
  });

  test('closing the drawer returns focus to the menu button and restores page scrolling', async () => {
    const { user } = await renderAt('/');
    const menuButton = screen.getByRole('button', { name: 'Open navigation menu' });

    await user.click(menuButton);
    expect(document.body.style.overflow).toBe('hidden');
    await user.keyboard('{Escape}');
    expect(menuButton).toHaveFocus();
    expect(document.body.style.overflow).toBe('');

    await user.click(menuButton);
    await user.click(screen.getByRole('button', { name: 'Close navigation menu' }));
    expect(menuButton).toHaveFocus();
    expect(document.body.style.overflow).toBe('');
    await screen.findByText('Server online');
  });
});

describe('backend status indicator (GET /health)', () => {
  test('shows "checking" while the first request is still in flight', async () => {
    let answer;
    vi.mocked(getBackendHealth).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await renderAt('/');
    expect(screen.getByText('Checking server…')).toBeInTheDocument();
    answer({ status: 'ok', db: 'connected' });
    expect(await screen.findByText('Server online')).toBeInTheDocument();
  });

  test.each([
    [{ status: 'ok', db: 'connected' }, 'Server online'],
    [{ status: 'degraded', db: 'disconnected' }, 'Database unavailable'],
  ])('health %j is shown as "%s"', async (body, label) => {
    vi.mocked(getBackendHealth).mockResolvedValue(body);
    await renderAt('/');
    expect(await screen.findByText(label)).toBeInTheDocument();
  });

  test('no response is shown as offline, and clicking re-checks', async () => {
    vi.mocked(getBackendHealth).mockRejectedValueOnce(new Error('Network Error'));
    const { user } = await renderAt('/');
    expect(await screen.findByText('Server offline')).toBeInTheDocument();

    vi.mocked(getBackendHealth).mockResolvedValueOnce({ status: 'ok', db: 'connected' });
    await user.click(screen.getByRole('button', { name: /Server offline/ }));
    await waitFor(() => expect(screen.getByText('Server online')).toBeInTheDocument());
    expect(getBackendHealth).toHaveBeenCalledTimes(2);
  });
});
