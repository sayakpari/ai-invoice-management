// Adds DOM matchers such as expect(el).toBeInTheDocument() to Vitest.
import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { clearToken } from '../auth/tokenStorage';

afterEach(() => {
  cleanup();
  // Every test starts signed out with empty browser storage.
  clearToken();
  window.sessionStorage.clear();
  window.localStorage.clear();
  document.body.style.overflow = '';
});
