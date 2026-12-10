'use strict';
/**
 * End-to-end integration check: REAL backend + REAL ai-service over HTTP (nothing mocked).
 *
 *   1. start the ai-service:   cd ai-service && INTERNAL_API_KEY=<k> uv run uvicorn main:app --port 8000
 *   2. run:                    cd backend && AI_SERVICE_KEY=<k> npm run test:integration
 *
 * Uses an in-memory MongoDB and the synthetic fixture tests/fixtures/sample-invoice.pdf.
 * Works without any LLM key (exercises the rule-based paths); with GEMINI_API_KEY set on the
 * ai-service it exercises the vision/LLM paths instead.
 */
const os = require('os');
const path = require('path');
const fs = require('fs');

process.env.NODE_ENV = 'test';
process.env.ENABLE_SCHEDULER = 'false';
process.env.AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000';
process.env.LOCAL_STORAGE_DIR = path.join(os.tmpdir(), `ai-invoice-integration-${process.pid}`);
if (!process.env.AI_SERVICE_KEY) {
  console.error('Set AI_SERVICE_KEY to the INTERNAL_API_KEY the ai-service was started with.');
  process.exit(2);
}

const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const request = require('supertest');
const createApp = require('../src/app');
const models = require('../src/models');
const invoiceService = require('../src/services/invoiceService');
const aiClient = require('../src/services/aiClient');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  -> ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
}

async function main() {
  const mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all(Object.values(models).map((m) => m.syncIndexes()));
  invoiceService.runtime.inline = true;
  const app = createApp();
  const auth = (t) => ({ Authorization: `Bearer ${t}` });

  try {
    const health = await aiClient.health();
    check('ai-service reachable from backend', health.status === 'ok', { llmConfigured: health.llmConfigured, ocrAvailable: health.ocrAvailable });

    const badKey = await fetch(`${process.env.AI_SERVICE_URL}/v1/validate`, { method: 'POST', headers: { 'X-Internal-Key': 'wrong', 'Content-Type': 'application/json' }, body: '{"invoice":{}}' });
    check('ai-service rejects a wrong internal key', badKey.status === 401, badKey.status);

    const reg = await request(app).post('/api/auth/register').send({
      name: 'Integration Owner', email: 'integration@example.com', password: 'Passw0rd1', businessName: 'Integration Buyer', gstin: '27AAACS1234A1Z2',
    });
    const token = reg.body.token;
    check('register business', reg.status === 201, reg.status);

    const pdf = fs.readFileSync(path.join(__dirname, '../tests/fixtures/sample-invoice.pdf'));
    const up = await request(app).post('/api/invoices/upload').set(auth(token)).attach('file', pdf, { filename: 'sample-invoice.pdf', contentType: 'application/pdf' });
    check('upload -> processed by ai-service', up.status === 201 && up.body.status === 'review_required', { status: up.body.status });

    const inv = (await request(app).get(`/api/invoices/${up.body.id}`).set(auth(token))).body;
    check('extraction method recorded', ['pdf_text', 'llm_vision', 'ocr'].includes(inv.extraction.method), inv.extraction.method);
    check('grand total extracted as integer paise', inv.data.grandTotal === 1180000, inv.data.grandTotal);
    check('vendor + GSTIN extracted', inv.data.vendor.name === 'Sharma Traders' && inv.data.vendor.gstin === '27AAPFU0939F1ZV', inv.data.vendor);
    check('invoice number and dates', inv.data.invoiceNumber === 'ST/2026/001' && inv.data.invoiceDate === '2026-11-01', [inv.data.invoiceNumber, inv.data.invoiceDate]);
    check('raw extraction stored separately', inv.extraction.raw && inv.extraction.raw.grandTotal === 1180000);
    check('GST validation ran in ai-service', ['passed', 'warnings', 'errors'].includes(inv.validation.status), { status: inv.validation.status, codes: inv.validation.issues.map((i) => i.code) });
    check('no arithmetic errors on a correct invoice', !inv.validation.issues.some((i) => i.category === 'arithmetic' && i.severity === 'error'));

    // Corrupt the total -> validation must flag the exact ₹200 difference (spec example).
    const edit = await request(app).put(`/api/invoices/${inv.id}`).set(auth(token)).send({ data: { grandTotal: 1200000 } });
    const mismatch = edit.body.validation.issues.find((i) => i.code === 'TOTAL_MISMATCH');
    check('edit re-validates: ₹200 total mismatch detected', mismatch && mismatch.difference === 20000, mismatch && mismatch.message);
    await request(app).put(`/api/invoices/${inv.id}`).set(auth(token)).send({ data: { grandTotal: 1180000 } });

    const ver = await request(app).post(`/api/invoices/${inv.id}/verify`).set(auth(token)).send({});
    check('verify', ver.status === 200 && ver.body.status === 'verified', ver.body.error || ver.body.status);

    const pay = await request(app).post('/api/payments').set(auth(token)).send({ invoiceId: inv.id, amount: 500000, method: 'upi' });
    check('partial payment', pay.body.invoice && pay.body.invoice.balance === 680000, pay.body.invoice);

    const chat1 = await request(app).post('/api/ai/chat').set(auth(token)).send({ message: 'How much do I owe Sharma Traders?' });
    const m1 = chat1.body.assistantMessage || {};
    check('chat: plan from ai-service', m1.intent === 'outstanding', { intent: m1.intent, planner: m1.meta && m1.meta.planner });
    check('chat: exact DB figure in answer', typeof m1.content === 'string' && m1.content.includes('₹6,800.00'), m1.content);
    check('chat: source reference', (m1.sources || []).some((s) => s.invoiceNumber === 'ST/2026/001'));

    const chat2 = await request(app).post('/api/ai/chat').set(auth(token)).send({ message: 'Which invoice had steel rods?' });
    const m2 = chat2.body.assistantMessage || {};
    check('chat: document search retrieves the invoice', m2.intent === 'document_search' && (m2.sources || []).some((s) => s.invoiceNumber === 'ST/2026/001'), { mode: m2.data && m2.data.retrievalMode });

    const chat3 = await request(app).post('/api/ai/chat').set(auth(token)).send({ message: 'How much do I owe Kapoor Mills?' });
    check('chat: unknown vendor -> explicit not found', /No vendor named "Kapoor Mills"/.test(chat3.body.assistantMessage && chat3.body.assistantMessage.content), chat3.body.assistantMessage && chat3.body.assistantMessage.content);
  } finally {
    await mongoose.disconnect();
    await mongo.stop();
    fs.rmSync(process.env.LOCAL_STORAGE_DIR, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} integration checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error('Integration check crashed:', e);
  process.exit(1);
});
