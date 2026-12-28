// Adds DOM matchers such as expect(el).toBeInTheDocument() to Vitest.
import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { clearToken } from '../auth/tokenStorage';
import { wakeConfig, resetServerWake } from '../api/serverWake';

// The "server waking up" retries and slow-request banner are switched off by default so tests that
// simulate a network error get it immediately. api/serverWake.test.jsx switches them on to test them.
const WAKE_DEFAULTS = { slowAfterMs: 1e9, retryWindowMs: 0, retryDelaysMs: [0] };
Object.assign(wakeConfig, WAKE_DEFAULTS);

afterEach(() => {
  cleanup();
  // Every test starts signed out with empty browser storage.
  clearToken();
  window.sessionStorage.clear();
  window.localStorage.clear();
  document.body.style.overflow = '';
  Object.assign(wakeConfig, WAKE_DEFAULTS);
  resetServerWake();
});
