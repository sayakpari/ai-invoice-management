'use strict';
/**
 * Centralised, validated environment configuration.
 * Every other module reads config from here — never from process.env directly —
 * so missing/invalid configuration fails fast at startup.
 */
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });
const { z } = require('zod');

const bool = (def) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGODB_URI: z.string().optional(),
  JWT_SECRET: z.string().optional(),
  JWT_EXPIRES_IN: z.string().default('1d'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  FRONTEND_URL: z.string().default('http://localhost:5173'),

  AI_SERVICE_URL: z.string().default('http://localhost:8000'),
  AI_SERVICE_KEY: z.string().optional(),
  AI_SERVICE_TIMEOUT_MS: z.coerce.number().int().positive().default(120000),
  // An invoice still "processing" after this long is treated as abandoned (e.g. the server restarted mid-job).
  PROCESSING_STALE_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),

  STORAGE_DRIVER: z.enum(['local', 'cloudinary']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default(path.resolve(__dirname, '../../storage')),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(10),

  VECTOR_SEARCH_MODE: z.enum(['atlas', 'local']).default('local'),
  ATLAS_VECTOR_INDEX: z.string().default('invoice_chunks_vector_index'),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: bool(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  EMAIL_FROM: z.string().default('AI Invoice Intelligence <no-reply@example.com>'),

  ENABLE_SCHEDULER: bool(true),
  REMINDER_CRON: z.string().default('0 9 * * *'), // 09:00 every day (Asia/Kolkata)
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(500),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
  TRUST_PROXY: bool(false),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration:', parsed.error.issues);
  process.exit(1);
}
const env = parsed.data;

if (env.NODE_ENV === 'production') {
  const missing = ['MONGODB_URI', 'JWT_SECRET', 'AI_SERVICE_KEY'].filter((k) => !env[k]);
  if (missing.length) {
    // eslint-disable-next-line no-console
    console.error(`Missing required production env vars: ${missing.join(', ')}`);
    process.exit(1);
  }
  if (env.JWT_SECRET.length < 32) {
    console.error('JWT_SECRET must be at least 32 characters in production');
    process.exit(1);
  }
}

// A live job makes at most two AI calls (extract + validate), each bounded by AI_SERVICE_TIMEOUT_MS.
// The stale threshold must exceed that, or a slow-but-alive job could be declared abandoned.
const minStaleMs = 2 * env.AI_SERVICE_TIMEOUT_MS + 60 * 1000;
if (env.PROCESSING_STALE_MS < minStaleMs) {
  // eslint-disable-next-line no-console
  console.error(`PROCESSING_STALE_MS must be at least 2 x AI_SERVICE_TIMEOUT_MS + 60000 (= ${minStaleMs})`);
  process.exit(1);
}

// Development/test default secret: obviously non-production, never used when NODE_ENV=production.
if (!env.JWT_SECRET) env.JWT_SECRET = 'dev-only-insecure-jwt-secret-change-me-0123456789';

env.corsOrigins = env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
env.isProd = env.NODE_ENV === 'production';
env.isTest = env.NODE_ENV === 'test';
env.emailConfigured = Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
env.cloudinaryConfigured = Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);

module.exports = env;
