'use strict';
/**
 * Recovery of invoices abandoned in `processing` / `uploaded` when the API process dies mid-job.
 *
 * An interrupted job is simulated the way it really looks in the database after a crash:
 * status "processing" with an old extraction.startedAt and no worker running.
 */
const h = require('./helpers');

const { app, request, expect, describe, test, before, after, beforeEach, models } = h;
const { Invoice, Notification } = models;
const invoiceService = require('../src/services/invoiceService');
const scheduler = require('../src/jobs/scheduler');

const MIN = 60 * 1000;
const STALE_MS = 15 * MIN; // matches the default PROCESSING_STALE_MS

before(h.startDb);
after(h.stopDb);
beforeEach(async () => {
  await h.clearDb();
  h.resetAiMock();
  invoiceService.runtime.inline = true;
});

/** Put an invoice into the state a crashed worker leaves behind. */
async function simulateCrash(id, { minutesAgo = 20, status = 'processing' } = {}) {
  const startedAt = new Date(Date.now() - minutesAgo * MIN);
  await Invoice.collection.updateOne(
    { _id: new h.models.Invoice.base.Types.ObjectId(String(id)) },
    { $set: { status, 'extraction.startedAt': startedAt, updatedAt: startedAt }, $inc: { 'extraction.attempts': 1 } },
  );
}

async function backdateUploaded(id, minutesAgo) {
  const t = new Date(Date.now() - minutesAgo * MIN);
  await Invoice.collection.updateOne(
    { _id: new h.models.Invoice.base.Types.ObjectId(String(id)) },
    { $set: { status: 'uploaded', createdAt: t, updatedAt: t }, $unset: { 'extraction.startedAt': '' } },
  );
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('abandoned processing: recovery and retry', () => {
  test('a stale "processing" invoice can be retried directly and completes', async () => {
    const O = await h.registerOwner();
    const up = await h.uploadInvoice(O.token);
    await simulateCrash(up.id);

    const retry = await request(app).post(`/api/invoices/${up.id}/reprocess`).set(h.auth(O.token));
    expect(retry.status).toBe(202);
    const inv = (await request(app).get(`/api/invoices/${up.id}`).set(h.auth(O.token))).body;
    expect(inv.status).toBe('review_required');
    expect(inv.data.grandTotal).toBe(1180000);
  });

  test('a stale "processing" invoice WITHOUT a start time is also retryable (retry and claim agree)', async () => {
    const O = await h.registerOwner();
    const up = await h.uploadInvoice(O.token);
    const old = new Date(Date.now() - 60 * MIN);
    await Invoice.collection.updateOne(
      { _id: (await Invoice.findById(up.id))._id },
      { $set: { status: 'processing', updatedAt: old }, $unset: { 'extraction.startedAt': '' } },
    );
    const retry = await request(app).post(`/api/invoices/${up.id}/reprocess`).set(h.auth(O.token));
    expect(retry.status).toBe(202);
    expect((await Invoice.findById(up.id)).status).toBe('review_required');
  });

  test('a recently started "processing" invoice is NOT retryable (job may still be running)', async () => {
    const O = await h.registerOwner();
    const up = await h.uploadInvoice(O.token);
    await simulateCrash(up.id, { minutesAgo: 1 });
    h.aiClient.extract.mockClear();

    const retry = await request(app).post(`/api/invoices/${up.id}/reprocess`).set(h.auth(O.token));
    expect(retry.status).toBe(409);
    expect(retry.body.error.message).toMatch(/still being processed/i);
    expect(h.aiClient.extract).not.toHaveBeenCalled();
    expect((await Invoice.findById(up.id)).status).toBe('processing');
  });

  test('recovery job marks only stale processing/uploaded invoices as failed and notifies their own business', async () => {
    const A = await h.registerOwner();
    const B = await h.registerOwner();
    const staleA = await h.uploadInvoice(A.token);
    const staleB = await h.uploadInvoice(B.token);
    const fresh = await h.uploadInvoice(A.token);
    const staleUploaded = await h.uploadInvoice(A.token);
    const freshUploaded = await h.uploadInvoice(A.token);
    await simulateCrash(staleA.id, { minutesAgo: 20 });
    await simulateCrash(staleB.id, { minutesAgo: 60 });
    await simulateCrash(fresh.id, { minutesAgo: 2 });
    await backdateUploaded(staleUploaded.id, 30);
    await backdateUploaded(freshUploaded.id, 1);
    h.aiClient.extract.mockClear();

    const res = await invoiceService.recoverStaleProcessing({ staleMs: STALE_MS });
    expect(res).toEqual({ recovered: 3 });
    expect(h.aiClient.extract).not.toHaveBeenCalled(); // recovery never calls the AI by itself

    const byId = async (id) => Invoice.findById(id).lean();
    for (const id of [staleA.id, staleB.id, staleUploaded.id]) {
      const inv = await byId(id);
      expect(inv.status).toBe('failed');
      expect(inv.extraction.error).toMatch(/interrupted|did not start/i);
    }
    expect((await byId(fresh.id)).status).toBe('processing');
    expect((await byId(freshUploaded.id)).status).toBe('uploaded');

    const notes = await Notification.find({ type: 'processing_failed' }).lean();
    const pairs = notes.map((n) => `${n.businessId}:${n.invoiceId}`).sort();
    const expected = [
      `${A.business.id}:${staleA.id}`, `${B.business.id}:${staleB.id}`, `${A.business.id}:${staleUploaded.id}`,
    ].sort();
    expect(pairs).toEqual(expected);

    // Recovered invoices are retryable through the normal endpoint, and only by their own business.
    const foreign = await request(app).post(`/api/invoices/${staleB.id}/reprocess`).set(h.auth(A.token));
    expect(foreign.status).toBe(404);
    const own = await request(app).post(`/api/invoices/${staleB.id}/reprocess`).set(h.auth(B.token));
    expect(own.status).toBe(202);
    expect((await byId(staleB.id)).status).toBe('review_required');
  });

  test('recovery is idempotent: a second run changes nothing and sends no second notification', async () => {
    const O = await h.registerOwner();
    const up = await h.uploadInvoice(O.token);
    await simulateCrash(up.id);
    expect(await invoiceService.recoverStaleProcessing({ staleMs: STALE_MS })).toEqual({ recovered: 1 });
    expect(await invoiceService.recoverStaleProcessing({ staleMs: STALE_MS })).toEqual({ recovered: 0 });
    expect(await Notification.countDocuments({ invoiceId: up.id, type: 'processing_failed' })).toBe(1);
  });

  test('verified, rejected, review_required and failed invoices are never touched, however old', async () => {
    const O = await h.registerOwner();
    const verified = await h.createVerifiedInvoice(O.token);
    const review = await h.uploadInvoice(O.token, { invoice: h.sampleInvoice({ invoiceNumber: 'R-1' }) });
    const rejected = await h.uploadInvoice(O.token, { invoice: h.sampleInvoice({ invoiceNumber: 'R-2' }) });
    await request(app).post(`/api/invoices/${rejected.id}/reject`).set(h.auth(O.token)).send({ reason: 'test' });
    h.aiClient.extract.mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 422 }));
    const failed = await h.uploadInvoice(O.token);

    const ids = [verified.id, review.id, rejected.id, failed.id];
    const old = new Date(Date.now() - 365 * 24 * 60 * MIN);
    await Invoice.collection.updateMany({}, { $set: { 'extraction.startedAt': old, createdAt: old, updatedAt: old } });
    const before = await Invoice.find({ _id: { $in: ids } }).lean();
    h.aiClient.extract.mockClear();

    expect(await invoiceService.recoverStaleProcessing({ staleMs: STALE_MS })).toEqual({ recovered: 0 });
    const afterDocs = await Invoice.find({ _id: { $in: ids } }).lean();
    expect(afterDocs.map((d) => [String(d._id), d.status, d.__v, d.updatedAt.getTime()]).sort())
      .toEqual(before.map((d) => [String(d._id), d.status, d.__v, d.updatedAt.getTime()]).sort());
    expect(h.aiClient.extract).not.toHaveBeenCalled();

    // Verified and rejected invoices still cannot be reprocessed through the API.
    for (const id of [verified.id, rejected.id]) {
      const r = await request(app).post(`/api/invoices/${id}/reprocess`).set(h.auth(O.token));
      expect(r.status).toBe(400);
    }
  });

  test('two simultaneous retries of a stale invoice run the extraction only once', async () => {
    const O = await h.registerOwner();
    const up = await h.uploadInvoice(O.token);
    await simulateCrash(up.id);
    h.aiClient.extract.mockClear();

    const [r1, r2] = await Promise.all([
      request(app).post(`/api/invoices/${up.id}/reprocess`).set(h.auth(O.token)),
      request(app).post(`/api/invoices/${up.id}/reprocess`).set(h.auth(O.token)),
    ]);
    expect([r1.status, r2.status].every((s) => s === 202 || s === 409)).toBe(true);
    expect(h.aiClient.extract).toHaveBeenCalledTimes(1);
    expect((await Invoice.findById(up.id)).status).toBe('review_required');
  });

  test('a late result from an abandoned ("zombie") worker cannot overwrite a newer attempt', async () => {
    const O = await h.registerOwner();
    h.aiClient.extract.mockRejectedValueOnce(Object.assign(new Error('first try fails'), { status: 422 }));
    const up = await h.uploadInvoice(O.token);
    expect((await Invoice.findById(up.id)).status).toBe('failed');

    // Attempt 1 starts and hangs (e.g. a very slow AI call)...
    const slow = deferred();
    h.aiClient.extract.mockReturnValueOnce(slow.promise);
    const zombie = invoiceService.processInvoice(up.id);
    await new Promise((r) => setTimeout(r, 50));
    expect((await Invoice.findById(up.id)).status).toBe('processing');

    // ...is declared dead after the stale threshold and recovered...
    await Invoice.collection.updateOne({ _id: (await Invoice.findById(up.id))._id }, { $set: { 'extraction.startedAt': new Date(Date.now() - 20 * MIN) } });
    expect(await invoiceService.recoverStaleProcessing({ staleMs: STALE_MS })).toEqual({ recovered: 1 });

    // ...the user retries and attempt 2 completes with the correct data...
    h.aiClient.extract.mockResolvedValueOnce(h.extractionResult(h.sampleInvoice({ invoiceNumber: 'NEW-2' })));
    await invoiceService.processInvoice(up.id);
    expect((await Invoice.findById(up.id)).data.invoiceNumber).toBe('NEW-2');

    // ...then attempt 1 finally returns. Its stale result must be discarded.
    slow.resolve(h.extractionResult(h.sampleInvoice({ invoiceNumber: 'OLD-1' })));
    await zombie;
    const inv = await Invoice.findById(up.id);
    expect(inv.status).toBe('review_required');
    expect(inv.data.invoiceNumber).toBe('NEW-2');
  });

  test('direct retry of a stale job (no recovery run in between) also fences out the zombie', async () => {
    const O = await h.registerOwner();
    h.aiClient.extract.mockRejectedValueOnce(Object.assign(new Error('first try fails'), { status: 422 }));
    const up = await h.uploadInvoice(O.token);

    const slow = deferred();
    h.aiClient.extract.mockReturnValueOnce(slow.promise);
    const zombie = invoiceService.processInvoice(up.id);
    await new Promise((r) => setTimeout(r, 50));
    await Invoice.collection.updateOne({ _id: (await Invoice.findById(up.id))._id }, { $set: { 'extraction.startedAt': new Date(Date.now() - 20 * MIN) } });

    // The user retries straight away; attempt 2 claims the stale job and is still running...
    const second = deferred();
    h.aiClient.extract.mockReturnValueOnce(second.promise);
    const current = invoiceService.processInvoice(up.id);
    await new Promise((r) => setTimeout(r, 50));

    // ...when attempt 1's late result arrives: it must not be saved.
    slow.resolve(h.extractionResult(h.sampleInvoice({ invoiceNumber: 'OLD-1' })));
    await zombie;
    const mid = await Invoice.findById(up.id);
    expect(mid.status).toBe('processing');
    expect(mid.data?.invoiceNumber ?? null).not.toBe('OLD-1');

    second.resolve(h.extractionResult(h.sampleInvoice({ invoiceNumber: 'NEW-2' })));
    await current;
    const done = await Invoice.findById(up.id);
    expect(done.status).toBe('review_required');
    expect(done.data.invoiceNumber).toBe('NEW-2');
  });

  test('a late FAILURE from a zombie worker cannot mark a newer attempt as failed', async () => {
    const O = await h.registerOwner();
    h.aiClient.extract.mockRejectedValueOnce(Object.assign(new Error('first try fails'), { status: 422 }));
    const up = await h.uploadInvoice(O.token);

    const slow = deferred();
    h.aiClient.extract.mockReturnValueOnce(slow.promise);
    const zombie = invoiceService.processInvoice(up.id);
    await new Promise((r) => setTimeout(r, 50));
    await Invoice.collection.updateOne({ _id: (await Invoice.findById(up.id))._id }, { $set: { 'extraction.startedAt': new Date(Date.now() - 20 * MIN) } });
    await invoiceService.recoverStaleProcessing({ staleMs: STALE_MS });

    // Attempt 2 is running (hangs) when attempt 1's error arrives.
    const second = deferred();
    h.aiClient.extract.mockReturnValueOnce(second.promise);
    const current = invoiceService.processInvoice(up.id);
    await new Promise((r) => setTimeout(r, 50));
    const notesBefore = await Notification.countDocuments({ invoiceId: up.id, type: 'processing_failed' });

    slow.reject(Object.assign(new Error('late timeout from attempt 1'), { status: 503 }));
    await zombie;
    const mid = await Invoice.findById(up.id);
    expect(mid.status).toBe('processing'); // attempt 2 is unaffected
    expect(mid.extraction.error ?? null).toBe(null);
    expect(await Notification.countDocuments({ invoiceId: up.id, type: 'processing_failed' })).toBe(notesBefore);

    second.resolve(h.extractionResult());
    await current;
    expect((await Invoice.findById(up.id)).status).toBe('review_required');
  });

  test('a stuck invoice is no longer undeletable: after recovery the owner can delete it', async () => {
    const O = await h.registerOwner();
    const up = await h.uploadInvoice(O.token);
    await simulateCrash(up.id);
    const blocked = await request(app).delete(`/api/invoices/${up.id}`).set(h.auth(O.token));
    expect(blocked.status).toBe(409); // still protected while it might be running
    await invoiceService.recoverStaleProcessing({ staleMs: STALE_MS });
    const del = await request(app).delete(`/api/invoices/${up.id}`).set(h.auth(O.token));
    expect(del.status).toBe(200);
  });

  test('the scheduler/admin job run includes recovery', async () => {
    const O = await h.registerOwner();
    const up = await h.uploadInvoice(O.token);
    await simulateCrash(up.id, { minutesAgo: 60 });
    const res = await scheduler.runAll();
    expect(res.recovery).toEqual({ recovered: 1 });
    expect((await Invoice.findById(up.id)).status).toBe('failed');
  });
});
