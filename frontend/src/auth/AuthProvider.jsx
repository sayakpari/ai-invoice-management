import { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { AuthContext } from './AuthContext';
import * as authApi from '../api/auth';
import { toApiError } from '../api/client';
import { getToken, setToken, clearToken, onSessionExpired } from './tokenStorage';

/**
 * Keeps track of who is signed in and exposes login / register / logout to the whole app.
 *
 * status:
 *   'loading'         — checking a saved token with GET /api/auth/me (on app start or retry)
 *   'authenticated'   — the backend confirmed the token; `user` and `business` are real data
 *   'unauthenticated' — no token, or the backend rejected it (401)
 *   'unverified'      — a token exists but the backend could not be reached / failed (network, 5xx).
 *                       The user is NOT treated as signed in; they can retry or sign out.
 *
 * `notice` is a short message for the login page ("Your session has expired…", "You have signed out.").
 */
const SIGNED_OUT = { status: 'unauthenticated', user: null, business: null, error: null };

export function AuthProvider({ children }) {
  const [state, setState] = useState(() => (getToken()
    ? { status: 'loading', user: null, business: null, error: null }
    : SIGNED_OUT));
  const [notice, setNotice] = useState(null);
  const [attempt, setAttempt] = useState(0); // bumping it re-runs the session check

  // Verify a saved token with the backend (on first load, after a refresh, or on "Try again").
  useEffect(() => {
    if (!getToken()) {
      setState(SIGNED_OUT);
      return undefined;
    }
    const controller = new AbortController();
    setState((s) => ({ ...s, status: 'loading', error: null }));
    authApi.getMe({ signal: controller.signal })
      .then(({ user, business }) => setState({ status: 'authenticated', user, business, error: null }))
      .catch((err) => {
        if (axios.isCancel(err)) return; // the effect was cleaned up; ignore
        const apiError = toApiError(err);
        if (apiError.status === 401) {
          clearToken();
          setState(SIGNED_OUT);
          setNotice({ type: 'info', message: 'Your session has expired. Please sign in again.' });
        } else {
          setState({ status: 'unverified', user: null, business: null, error: apiError });
        }
      });
    return () => controller.abort();
  }, [attempt]);

  // The API client reports a rejected token on ANY request → sign out here.
  useEffect(() => onSessionExpired(() => {
    setState(SIGNED_OUT);
    setNotice({ type: 'info', message: 'Your session has expired or was ended. Please sign in again.' });
  }), []);

  const startSession = useCallback(({ token, user, business }) => {
    setToken(token);
    setNotice(null);
    setState({ status: 'authenticated', user, business, error: null });
  }, []);

  /** Throws the normalised API error ({status, code, message, details}) on failure. */
  const login = useCallback(async (credentials) => {
    try {
      startSession(await authApi.login(credentials));
    } catch (err) {
      throw toApiError(err);
    }
  }, [startSession]);

  const register = useCallback(async (fields) => {
    try {
      startSession(await authApi.register(fields));
    } catch (err) {
      throw toApiError(err);
    }
  }, [startSession]);

  /**
   * Revokes the token on the server (best effort — if the backend is down the token is still
   * removed from this browser), then clears it locally.
   */
  const logout = useCallback(async () => {
    try {
      if (getToken()) await authApi.logout();
    } catch {
      /* already invalid or backend unreachable: local sign-out still happens */
    } finally {
      clearToken();
      setState(SIGNED_OUT);
      setNotice({ type: 'success', message: 'You have signed out.' });
    }
  }, []);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  /** After a password change the backend revokes old tokens and returns a new session: keep the user signed in. */
  const replaceSession = useCallback((payload) => startSession(payload), [startSession]);
  /** Profile / business edits: update what the shell shows without a reload. */
  const updateUser = useCallback((changes) => setState((s) => ({
    ...s,
    user: changes.user ? { ...s.user, ...changes.user } : s.user,
    business: changes.business ? { ...s.business, ...changes.business } : s.business,
  })), []);
  const clearNotice = useCallback(() => setNotice(null), []);

  const value = useMemo(
    () => ({ ...state, notice, login, register, logout, retry, clearNotice, replaceSession, updateUser }),
    [state, notice, login, register, logout, retry, clearNotice, replaceSession, updateUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
