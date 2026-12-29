'use strict';
/**
 * Centralised, validated environment configuration.
 * Every other module reads config from here — never from process.env directly —
 * so missing/invalid configuration fails fast at startup.
 */
const net = require('net');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });
const { z } = require('zod');

const bool = (def) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

/** Whole number, 0 or more. Blank (KEY=) means the default, never 0. */
const limitOf = (def) => z.preprocess((v) => (typeof v === 'string' && !v.trim() ? undefined : v), z.coerce.number().int().min(0).default(def));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGODB_URI: z.string().optional(),
  // Optional, comma-separated IP addresses: only for computers where Node.js cannot use the system DNS.
  DNS_SERVERS: z.string().default('').refine(
    (v) => v.split(',').map((s) => s.trim()).filter(Boolean).every((s) => net.isIP(s)),
    'must be IP addresses separated by commas, e.g. 1.1.1.1,8.8.8.8',
  ),
  JWT_SECRET: z.string().optional(),
  JWT_EXPIRES_IN: z.string().default('1d'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  FRONTEND_URL: z.string().default('http://localhost:5173'),

  AI_SERVICE_URL: z.string().default('http://localhost:8000'),
  AI_SERVICE_KEY: z.string().optional(),
  AI_SERVICE_TIMEOUT_MS: z.coerce.number().int().positive().default(120000),
  // How long verifying, editing a verified bill and the assistant wait for a sleeping AI service to wake up.
  AI_WAKE_TIMEOUT_MS: z.coerce.number().int().positive().default(90000),
  // Limits on AI document reading (upload + reprocess). 0 turns AI reading off.
  AI_READS_PER_USER_PER_MINUTE: limitOf(10),
  AI_READS_PER_BUSINESS_PER_DAY: limitOf(50),
  AI_READS_PER_DAY_TOTAL: limitOf(200),
  // All demo accounts together (their password is public), so visitors cannot use up the Gemini quota.
  AI_READS_DEMO_PER_DAY: limitOf(5),
  AI_CHATS_DEMO_PER_DAY: limitOf(40),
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
  EMAIL_FROM: z.string().default('AI Invoice Management <no-reply@example.com>'),

  ENABLE_SCHEDULER: bool(true),
  REMINDER_CRON: z.string().default('0 9 * * *'), // 09:00 every day (Asia/Kolkata)
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(500),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
  TRUST_PROXY: bool(false),
});

/** Placeholder-looking secrets are refused even if they are long enough. */
const PLACEHOLDER_RE = /change[-_ ]?me|replace[-_ ]?me|your[-_ ]|placeholder|example|dev-only|insecure|^x+$/i;
const DEV_JWT_SECRET = 'dev-only-insecure-jwt-secret-change-me-0123456789';

function isRealSecret(v, minLength) {
  return typeof v === 'string' && v.length >= minLength && !PLACEHOLDER_RE.test(v);
}

/**
 * Validate configuration. Pure function (no process.exit) so it can be unit tested.
 *
 * Secrets rule: the built-in development JWT secret and an open AI service are only allowed when
 * NODE_ENV is EXPLICITLY "development" or "test". If NODE_ENV is missing, misspelled or "production",
 * a real JWT_SECRET (32+ chars) and AI_SERVICE_KEY (16+ chars) are required, so a forgotten NODE_ENV
 * on a server can never fall back to a secret that is printed in this file.
 *
 * Returns { env, errors }: errors is a list of human-readable problems (empty = OK).
 */
function loadEnv(raw) {
  const explicitMode = raw.NODE_ENV;
  const parsedEnv = schema.safeParse(raw);
  if (!parsedEnv.success) {
    return { env: null, errors: parsedEnv.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
  }
  const env = parsedEnv.data;
  const errors = [];
  const devOrTest = explicitMode === 'development' || explicitMode === 'test';

  if (!devOrTest) {
    if (!isRealSecret(env.JWT_SECRET, 32)) {
      errors.push('JWT_SECRET must be set to a random value of at least 32 characters (or set NODE_ENV=development for local work)');
    }
    if (!isRealSecret(env.AI_SERVICE_KEY, 16)) {
      errors.push('AI_SERVICE_KEY must be set to a random value of at least 16 characters (or set NODE_ENV=development for local work)');
    }
  }
  if (env.NODE_ENV === 'production') {
    if (!env.MONGODB_URI) errors.push('MONGODB_URI is required in production');
    if (env.STORAGE_DRIVER !== 'cloudinary') errors.push('STORAGE_DRIVER must be "cloudinary" in production (local disk is wiped on most hosts)');
  }

  if (env.STORAGE_DRIVER === 'cloudinary' && !(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET)) {
    errors.push('STORAGE_DRIVER=cloudinary needs CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET');
  }

  // A live job makes at most two AI calls (extract + validate), each bounded by AI_SERVICE_TIMEOUT_MS.
  // The stale threshold must exceed that, or a slow-but-alive job could be declared abandoned.
  const minStaleMs = 2 * env.AI_SERVICE_TIMEOUT_MS + 60 * 1000;
  if (env.PROCESSING_STALE_MS < minStaleMs) {
    errors.push(`PROCESSING_STALE_MS must be at least 2 x AI_SERVICE_TIMEOUT_MS + 60000 (= ${minStaleMs})`);
  }
  if (errors.length) return { env: null, errors };

  // Development/test only (guarded above): a fixed, obviously non-production secret.
  if (!env.JWT_SECRET) env.JWT_SECRET = DEV_JWT_SECRET;

  env.corsOrigins = env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  env.dnsServers = env.DNS_SERVERS.split(',').map((s) => s.trim()).filter(Boolean);
  env.isProd = env.NODE_ENV === 'production';
  env.isTest = env.NODE_ENV === 'test';
  env.emailConfigured = Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
  env.cloudinaryConfigured = Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
  return { env, errors: [] };
}

const { env, errors } = loadEnv(process.env);
if (errors.length) {
  console.error(`Refusing to start — invalid configuration:\n  - ${errors.join('\n  - ')}`);
  process.exit(1);
}

module.exports = env;
module.exports.loadEnv = loadEnv;
