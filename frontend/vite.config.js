/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The backend runs on http://localhost:5000 in development.
// Proxying /api and /health through Vite means the browser talks to ONE origin (localhost:5173):
// no CORS configuration is needed in development and the API URL never has to be hard-coded.
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:5000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true, // the backend's CORS_ORIGINS expects exactly this port
    proxy: {
      '/api': BACKEND_URL,
      '/health': BACKEND_URL,
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.js'],
    css: false,
  },
});
