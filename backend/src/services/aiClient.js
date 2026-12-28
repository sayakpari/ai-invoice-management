'use strict';
/**
 * HTTP client for the Python ai-service. The ai-service is STATELESS and has no database
 * credentials: it receives only the data needed for one operation and returns a result.
 * Every request carries a shared secret (X-Internal-Key) so the service is not publicly usable.
 */
const env = require('../config/env');
const AppError = require('../utils/AppError');

const RETRY_MS = env.isTest ? 20 : 3000;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * waitForWake: free hosting puts the AI service to sleep; its proxy then holds the request, or answers
 * 502/503/504 or an HTML page, for about a minute. Such calls wait up to AI_WAKE_TIMEOUT_MS and try again.
 * Only for calls that are safe to repeat. A refused connection (nothing running) still fails at once.
 */
async function call(path, options = {}) {
  if (!options.waitForWake) return callOnce(path, options);
  const deadline = Date.now() + env.AI_WAKE_TIMEOUT_MS;
  for (;;) {
    try {
      return await callOnce(path, { ...options, timeoutMs: Math.max(1, deadline - Date.now()) });
    } catch (err) {
      if (!err.asleep || Date.now() + RETRY_MS >= deadline) throw err;
      await sleep(RETRY_MS);
    }
  }
}

async function callOnce(path, { method = 'POST', json, form, timeoutMs = env.AI_SERVICE_TIMEOUT_MS } = {}) {
  const headers = { 'X-Internal-Key': env.AI_SERVICE_KEY || '' };
  let body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = form;
  }

  let res;
  try {
    res = await fetch(`${env.AI_SERVICE_URL}${path}`, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const reason = err.name === 'TimeoutError' ? 'timed out' : 'is unreachable';
    throw new AppError(503, 'AI_SERVICE_UNAVAILABLE', `AI service ${reason}`);
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  // Our service always answers JSON; anything else here is the hosting proxy speaking for a sleeping service.
  if (payload === null && (res.ok || [502, 503, 504].includes(res.status))) {
    throw Object.assign(new AppError(503, 'AI_SERVICE_UNAVAILABLE', 'AI service is not ready yet'), { asleep: true });
  }
  if (!res.ok) {
    const detail = payload?.detail;
    const message = (typeof detail === 'string' && detail) || detail?.message || `AI service error (${res.status})`;
    const code = detail?.code || (res.status >= 500 ? 'AI_SERVICE_ERROR' : 'AI_REQUEST_REJECTED');
    // 400 = the user's own input was wrong (e.g. an impossible date in a question): pass it on as 400.
    throw new AppError(res.status >= 500 ? 502 : res.status === 400 ? 400 : 422, code, message);
  }
  return payload;
}

module.exports = {
  health: () => call('/health', { method: 'GET', timeoutMs: 5000 }),

  /** Extract structured invoice data from a document. */
  extract(buffer, mimeType, filename) {
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mimeType }), filename);
    return call('/v1/extract', { form });
  },

  /** Run the rule-based GST validation engine on invoice data (amounts in paise). */
  validate(invoice, context, { waitForWake = false } = {}) {
    return call('/v1/validate', { json: { invoice, context }, timeoutMs: 15000, waitForWake });
  },

  /** Embed texts. Returns { model, dimensions, vectors } or throws if no provider configured. */
  embed(texts, taskType = 'RETRIEVAL_DOCUMENT') {
    return call('/v1/embed', { json: { texts, taskType }, timeoutMs: 30000 });
  },

  /** Turn a natural-language question into a whitelisted, structured query plan. */
  plan(question, context) {
    return call('/v1/chat/plan', { json: { question, ...context }, waitForWake: true });
  },

  /** Phrase an answer from DB-computed facts + retrieved snippets (with numeric grounding check). */
  answer(payload) {
    return call('/v1/chat/answer', { json: payload, timeoutMs: 45000 });
  },
};
