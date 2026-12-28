'use strict';
/** HTTP client for the AI service, against a small local server that behaves like a sleeping free-plan host. No database. */
require('./setupEnv');
const http = require('node:http');
const { describe, test, before, after, beforeEach } = require('node:test');
const { expect } = require('expect');
const env = require('../src/config/env');
const aiClient = require('../src/services/aiClient');

const original = { url: env.AI_SERVICE_URL, wake: env.AI_WAKE_TIMEOUT_MS };
let server;
let calls;
let answers; // one entry per request; the last one repeats
const proxyError = { status: 502, type: 'text/html', body: '<h1>Bad gateway</h1>' };
const loadingPage = { status: 200, type: 'text/html', body: '<h1>Service waking up</h1>' };
const json = (body, status = 200) => ({ status, type: 'application/json', body: JSON.stringify(body) });

before(async () => {
  server = http.createServer((req, res) => {
    calls.push(req.url);
    const a = answers[Math.min(calls.length, answers.length) - 1];
    if (a === 'HANG') return;
    res.writeHead(a.status, { 'Content-Type': a.type });
    res.end(a.body);
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  env.AI_SERVICE_URL = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  env.AI_SERVICE_URL = original.url;
  env.AI_WAKE_TIMEOUT_MS = original.wake;
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  calls = [];
  env.AI_WAKE_TIMEOUT_MS = 5000;
});

describe('a sleeping AI service', () => {
  test('the wait is 60-90 seconds by default', () => {
    expect(original.wake).toBeGreaterThanOrEqual(60000);
    expect(original.wake).toBeLessThanOrEqual(90000);
  });

  test('the GST check keeps trying until the service is awake', async () => {
    answers = [proxyError, loadingPage, json({ status: 'passed', issues: [] })];
    expect(await aiClient.validate({}, {}, { waitForWake: true })).toEqual({ status: 'passed', issues: [] });
    expect(calls).toHaveLength(3);
  });

  test('the assistant waits in the same way', async () => {
    answers = [proxyError, json({ plan: { intent: 'help' }, planner: 'rules' })];
    expect((await aiClient.plan('hello', { today: '2026-12-28' })).planner).toBe('rules');
    expect(calls).toHaveLength(2);
  });

  test('without waitForWake there is one try, and an HTML page is never taken for a result', async () => {
    answers = [loadingPage];
    await expect(aiClient.validate({}, {})).rejects.toMatchObject({ status: 503, code: 'AI_SERVICE_UNAVAILABLE' });
    expect(calls).toHaveLength(1);
  });

  test('gives up when the time is over, also when the request just hangs', async () => {
    env.AI_WAKE_TIMEOUT_MS = 300;
    for (const a of [proxyError, 'HANG']) {
      answers = [a];
      const started = Date.now();
      await expect(aiClient.validate({}, {}, { waitForWake: true })).rejects.toMatchObject({ code: 'AI_SERVICE_UNAVAILABLE' });
      expect(Date.now() - started).toBeLessThan(2000);
    }
  });

  test('a real error answer from the service is not repeated', async () => {
    answers = [json({ detail: { code: 'BAD', message: 'broken' } }, 502)];
    await expect(aiClient.validate({}, {}, { waitForWake: true })).rejects.toMatchObject({ message: 'broken' });
    expect(calls).toHaveLength(1);
  });

  test('document reading is never repeated by itself: it may cost money', async () => {
    answers = [proxyError];
    await expect(aiClient.extract(Buffer.from('x'), 'application/pdf', 'a.pdf')).rejects.toMatchObject({ code: 'AI_SERVICE_UNAVAILABLE' });
    expect(calls).toHaveLength(1);
  });
});
