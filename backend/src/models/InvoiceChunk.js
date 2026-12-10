'use strict';
const mongoose = require('mongoose');

/**
 * RAG store: text chunks of verified invoices with their embedding vectors.
 * Kept in its own collection so the Atlas Vector Search index only covers this data,
 * and so re-indexing an invoice is a simple delete+insert by invoiceId.
 *
 * Atlas index definition (see docs/AI_DESIGN.md):
 *   { fields: [ {type:"vector", path:"embedding", numDimensions:768, similarity:"cosine"},
 *               {type:"filter", path:"businessId"} ] }
 */
const invoiceChunkSchema = new mongoose.Schema(
  {
    businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true },
    chunkIndex: { type: Number, required: true },
    kind: { type: String, enum: ['summary', 'items', 'document'], required: true },
    text: { type: String, required: true, maxlength: 4000 },
    embedding: { type: [Number], default: undefined },
    embeddingModel: String,
  },
  { timestamps: true },
);

invoiceChunkSchema.index({ businessId: 1, invoiceId: 1 });
invoiceChunkSchema.index({ text: 'text' }); // keyword fallback when no embedding provider is configured

module.exports = mongoose.model('InvoiceChunk', invoiceChunkSchema);
