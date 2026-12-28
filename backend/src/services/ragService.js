'use strict';
/**
 * Retrieval layer for the AI assistant (the "R" in RAG).
 *
 * Indexing (on verify / edit of a verified invoice):
 *   invoice -> chunks [summary, line items, document text windows] -> embeddings -> InvoiceChunk
 *
 * Retrieval (semantic questions only — numeric questions use aggregation pipelines instead):
 *   VECTOR_SEARCH_MODE=atlas : MongoDB Atlas $vectorSearch with a businessId pre-filter
 *   VECTOR_SEARCH_MODE=local : cosine similarity computed in-process over this business's chunks
 *   no embedding provider    : MongoDB $text keyword search (clearly reported as "keyword" mode)
 * Chunks saved without an embedding (e.g. verified before a Gemini key was set) are invisible to vector search, so
 * keyword search always covers those too.
 *
 * Every path filters by businessId BEFORE ranking, so another business's chunks can never be returned.
 */
const mongoose = require('mongoose');
const { InvoiceChunk, Invoice } = require('../models');
const aiClient = require('./aiClient');
const env = require('../config/env');
const logger = require('../utils/logger');
const { formatINR } = require('../utils/money');
const { toDateOnlyString } = require('../utils/dates');

const CHUNK_SIZE = 900;
const CHUNK_OVERLAP = 150;
const MAX_DOC_CHUNKS = 8;
const LOCAL_SCAN_LIMIT = 5000;

function chunkText(text, size = CHUNK_SIZE, overlap = CHUNK_OVERLAP) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const out = [];
  for (let start = 0; start < clean.length && out.length < MAX_DOC_CHUNKS; start += size - overlap) {
    out.push(clean.slice(start, start + size));
  }
  return out;
}

/** Build the text chunks for one invoice. Exported for unit tests. */
function buildChunks(invoice, documentText) {
  const d = invoice.data || {};
  const header = `Invoice ${d.invoiceNumber || '(no number)'} from ${d.vendor?.name || 'unknown vendor'}`;
  const summary = [
    header,
    d.vendor?.gstin ? `Vendor GSTIN ${d.vendor.gstin}` : null,
    d.invoiceDate ? `dated ${toDateOnlyString(d.invoiceDate)}` : null,
    d.dueDate ? `due ${toDateOnlyString(d.dueDate)}` : null,
    d.grandTotal != null ? `grand total ${formatINR(d.grandTotal)}` : null,
    d.taxableValue != null ? `taxable value ${formatINR(d.taxableValue)}` : null,
    d.paymentTerms ? `payment terms: ${d.paymentTerms}` : null,
    d.poNumber ? `PO ${d.poNumber}` : null,
    d.customer?.name ? `billed to ${d.customer.name}` : null,
  ].filter(Boolean).join('; ');

  const chunks = [{ kind: 'summary', text: summary }];
  const items = (d.items || [])
    .map((it) => [it.description, it.hsnSac ? `HSN/SAC ${it.hsnSac}` : null, it.quantity != null ? `qty ${it.quantity}${it.unit ? ` ${it.unit}` : ''}` : null, it.lineTotal != null ? formatINR(it.lineTotal) : null].filter(Boolean).join(', '))
    .filter(Boolean);
  if (items.length) chunks.push({ kind: 'items', text: `${header}. Line items: ${items.join(' | ')}`.slice(0, 3900) });
  for (const t of chunkText(documentText)) chunks.push({ kind: 'document', text: `${header}. Document text: ${t}` });
  return chunks.map((c, i) => ({ ...c, chunkIndex: i }));
}

async function indexInvoice(invoiceId) {
  const invoice = await Invoice.findById(invoiceId).select('+extraction.documentText');
  if (!invoice || invoice.status !== 'verified') return { indexed: 0 };
  const chunks = buildChunks(invoice, invoice.extraction?.documentText);

  let vectors = null;
  let model = null;
  try {
    const res = await aiClient.embed(chunks.map((c) => c.text));
    vectors = res.vectors;
    model = res.model;
  } catch (err) {
    logger.warn('Embedding unavailable; indexing chunks for keyword search only', { invoiceId: String(invoiceId), err: err.message });
  }

  await InvoiceChunk.deleteMany({ businessId: invoice.businessId, invoiceId: invoice._id });
  await InvoiceChunk.insertMany(chunks.map((c, i) => ({
    businessId: invoice.businessId,
    invoiceId: invoice._id,
    chunkIndex: c.chunkIndex,
    kind: c.kind,
    text: c.text,
    embedding: vectors ? vectors[i] : undefined,
    embeddingModel: model || undefined,
  })));
  await Invoice.updateOne({ _id: invoice._id }, { $set: { indexedAt: new Date() } });
  return { indexed: chunks.length, embedded: Boolean(vectors) };
}

async function removeInvoice(businessId, invoiceId) {
  await InvoiceChunk.deleteMany({ businessId, invoiceId });
}

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

/**
 * Semantic search scoped to one business.
 * @returns {{mode: 'atlas'|'local'|'keyword', results: Array}}
 */
async function search(businessId, query, k = 6) {
  const bid = new mongoose.Types.ObjectId(String(businessId));
  let queryVector = null;
  try {
    const res = await aiClient.embed([query], 'RETRIEVAL_QUERY');
    queryVector = res.vectors[0];
  } catch (err) {
    logger.warn('Query embedding unavailable; falling back to keyword search', { err: err.message });
  }

  const keyword = (extra, limit) => InvoiceChunk.find({ businessId: bid, $text: { $search: query }, ...extra }, { score: { $meta: 'textScore' } })
    .select('invoiceId text kind')
    .sort({ score: { $meta: 'textScore' } })
    .limit(limit)
    .lean();

  let results;
  let mode;
  if (queryVector && env.VECTOR_SEARCH_MODE === 'atlas') {
    mode = 'atlas';
    results = await InvoiceChunk.aggregate([
      {
        $vectorSearch: {
          index: env.ATLAS_VECTOR_INDEX,
          path: 'embedding',
          queryVector,
          numCandidates: Math.max(100, k * 20),
          limit: k,
          filter: { businessId: bid },
        },
      },
      { $project: { invoiceId: 1, text: 1, kind: 1, score: { $meta: 'vectorSearchScore' } } },
    ]);
  } else if (queryVector) {
    mode = 'local';
    const chunks = await InvoiceChunk.find({ businessId: bid, embedding: { $exists: true, $ne: [] } })
      .select('invoiceId text kind embedding')
      .limit(LOCAL_SCAN_LIMIT)
      .lean();
    results = chunks
      .filter((c) => c.embedding.length === queryVector.length)
      .map((c) => ({ invoiceId: c.invoiceId, text: c.text, kind: c.kind, score: cosine(queryVector, c.embedding) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  } else {
    mode = 'keyword';
    results = await keyword({}, k);
  }
  if (mode !== 'keyword') {
    const unembedded = await keyword({ 'embedding.0': { $exists: false } }, k);
    if (!results.length) {
      mode = 'keyword';
      results = unembedded;
    } else if (unembedded.length) {
      // The scores are not comparable. Exact word matches go first, but leave at least half for vector results.
      const first = unembedded.slice(0, Math.max(Math.floor(k / 2), k - results.length));
      results = [...first, ...results].slice(0, k);
    }
  }

  // Attach invoice metadata (again scoped by businessId) for source references.
  const ids = [...new Set(results.map((r) => String(r.invoiceId)))];
  const invoices = await Invoice.find({ _id: { $in: ids }, businessId: bid, status: 'verified' })
    .select('data.invoiceNumber data.vendor.name data.invoiceDate')
    .lean();
  const byId = new Map(invoices.map((i) => [String(i._id), i]));
  return {
    mode,
    results: results
      .filter((r) => byId.has(String(r.invoiceId)))
      .map((r) => {
        const inv = byId.get(String(r.invoiceId));
        return {
          invoiceId: r.invoiceId,
          invoiceNumber: inv.data?.invoiceNumber || null,
          vendorName: inv.data?.vendor?.name || null,
          invoiceDate: inv.data?.invoiceDate || null,
          kind: r.kind,
          text: r.text,
          score: Math.round((r.score || 0) * 1000) / 1000,
        };
      }),
  };
}

module.exports = { indexInvoice, removeInvoice, search, buildChunks, chunkText, cosine };
