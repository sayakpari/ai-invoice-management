import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import App from '../App';
import { routes } from '../routes';
import { setToken, reloadTokenFromStorage } from '../auth/tokenStorage';

/** Render the whole app (AuthProvider + real routes) at a URL, in memory. */
export function renderApp(path = '/') {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup();
  render(<App router={router} />);
  return { router, user };
}

/**
 * Same, but as a signed-in user: puts a token issued by the fake backend into sessionStorage
 * (as a previous login would have), re-reads it like a page refresh, and waits for the shell.
 */
export async function renderSignedIn(backend, path = '/') {
  setToken(backend.issueTokenFor());
  reloadTokenFromStorage();
  const result = renderApp(path);
  await screen.findByRole('navigation', { name: 'Main navigation' });
  return result;
}
