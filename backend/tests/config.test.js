'use strict';
/** Startup configuration rules (src/config/env.js → loadEnv). Pure function: no process is started. */
require('./setupEnv');
const { describe, test } = require('node:test');
const { expect } = require('expect');
const { loadEnv } = require('../src/config/env');

const REAL_JWT = 'a3f9c27e1b8d4f6a9c0e2b7d5f1a8c3e6b9d2f4a7c1e8b5d';
const REAL_KEY = '9d2f4a7c1e8b5d3a';

describe('secrets are required unless NODE_ENV is explicitly development or test', () => {
  test('NODE_ENV missing and no JWT secret → refuses to start', () => {
    const { env, errors } = loadEnv({});
    expect(env).toBeNull();
    expect(errors.join(' ')).toMatch(/JWT_SECRET/);
    expect(errors.join(' ')).toMatch(/AI_SERVICE_KEY/);
  });

  test('NODE_ENV missing but real secrets given → starts', () => {
    const { env, errors } = loadEnv({ JWT_SECRET: REAL_JWT, AI_SERVICE_KEY: REAL_KEY });
    expect(errors).toEqual([]);
    expect(env.JWT_SECRET).toBe(REAL_JWT);
  });

  test('explicit development or test may use the built-in dev secret', () => {
    for (const NODE_ENV of ['development', 'test']) {
      const { env, errors } = loadEnv({ NODE_ENV });
      expect(errors).toEqual([]);
      expect(env.JWT_SECRET).toMatch(/dev-only/);
    }
  });

  test('a misspelled NODE_ENV is rejected, never treated as development', () => {
    const { env, errors } = loadEnv({ NODE_ENV: 'dev' });
    expect(env).toBeNull();
    expect(errors.length).toBeGreaterThan(0);
  });

  test('short or placeholder secrets are refused', () => {
    for (const JWT_SECRET of ['short', 'change-me-change-me-change-me-change-me', 'dev-only-insecure-jwt-secret-change-me-0123456789', 'x'.repeat(40)]) {
      const { errors } = loadEnv({ JWT_SECRET, AI_SERVICE_KEY: REAL_KEY });
      expect(errors.join(' ')).toMatch(/JWT_SECRET/);
    }
    expect(loadEnv({ JWT_SECRET: REAL_JWT, AI_SERVICE_KEY: 'short' }).errors.join(' ')).toMatch(/AI_SERVICE_KEY/);
  });

  test('production also needs MongoDB and cloud file storage', () => {
    const base = { NODE_ENV: 'production', JWT_SECRET: REAL_JWT, AI_SERVICE_KEY: REAL_KEY };
    const { errors } = loadEnv(base);
    expect(errors.join(' ')).toMatch(/MONGODB_URI/);
    expect(errors.join(' ')).toMatch(/STORAGE_DRIVER/);

    const ok = loadEnv({
      ...base, MONGODB_URI: 'mongodb://db.invalid/app', STORAGE_DRIVER: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'n', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's',
    });
    expect(ok.errors).toEqual([]);
    expect(ok.env.isProd).toBe(true);
  });

  test('cloudinary without credentials is refused', () => {
    const { errors } = loadEnv({ NODE_ENV: 'development', STORAGE_DRIVER: 'cloudinary' });
    expect(errors.join(' ')).toMatch(/CLOUDINARY/);
  });
});
