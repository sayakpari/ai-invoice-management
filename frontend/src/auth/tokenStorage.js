/**
 * The ONLY module that reads or writes the access token.
 *
 * Strategy: memory + sessionStorage.
 *   - `currentToken` (a module variable) is what requests actually use.
 *   - sessionStorage keeps a copy so a page refresh in the SAME tab stays signed in.
 *     It is cleared when the tab is closed and is not shared with other tabs.
 *   - localStorage is never used (it survives browser restarts and is shared by every tab).
 *   - Passwords are never stored anywhere.
 *
 * Limitation (see docs/AUTHENTICATION.md): any JavaScript running on this page can read
 * sessionStorage, so an XSS bug could steal the token. The backend limits the damage with a
 * 1-day expiry and server-side revocation on logout.
 */
export const TOKEN_KEY = 'aii.accessToken';

function safeSession() {
  try {
    return window.sessionStorage; // may throw when storage is blocked by browser settings
  } catch {
    return null;
  }
}

function readStored() {
  try {
    return safeSession()?.getItem(TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

// Restored once when the app loads (e.g. after a refresh).
let currentToken = readStored();
const expiryListeners = new Set();

export function getToken() {
  return currentToken;
}

export function setToken(token) {
  currentToken = token;
  try {
    safeSession()?.setItem(TOKEN_KEY, token);
  } catch {
    // Storage full/blocked: the session still works in memory, it just won't survive a refresh.
  }
}

export function clearToken() {
  currentToken = null;
  try {
    safeSession()?.removeItem(TOKEN_KEY);
  } catch {
    /* nothing to clear */
  }
}

/** Re-read sessionStorage (used by tests to simulate a page refresh). */
export function reloadTokenFromStorage() {
  currentToken = readStored();
  return currentToken;
}

/**
 * Called by the API client when the backend rejects the token (401).
 * The token is cleared first, then listeners (the AuthProvider) are told the session ended.
 */
export function expireSession(message) {
  clearToken();
  expiryListeners.forEach((fn) => fn(message));
}

export function onSessionExpired(listener) {
  expiryListeners.add(listener);
  return () => expiryListeners.delete(listener);
}
