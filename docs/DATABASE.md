# Database

MongoDB with Mongoose 9. Schemas live in `backend/src/models/`; indexes are created at server start with
`syncIndexes()` (`src/server.js`). Eleven collections.

## Conventions
| Topic | Rule |
|---|---|
| Money | Integer **paise** (`Number.isSafeInteger` validators). ₹11,800.00 is stored as `1180000`. |
| Calendar dates | `Date` at UTC midnight; "today" is computed in IST |
| Tenancy | Every business-owned document has `businessId`; every service query includes it |
| Timestamps | `createdAt` / `updatedAt` via Mongoose `timestamps` (ActivityLog: `createdAt` only) |
| Binaries | Never stored in MongoDB — `Invoice.document` holds a storage pointer only |
| Concurrency | `Invoice` uses `optimisticConcurrency` (version key `__v`, exposed as `version` in the API) |

## Relationships
```
Business 1──* User (owner/accountant)          User(admin) has no businessId
Business 1──* Invoice *──1 Vendor
Invoice  1──* Payment
Invoice  1──* InvoiceChunk  (RAG)
Business 1──* Notification, ActivityLog
User     1──* Conversation 1──* ChatMessage
```

## Collections

### users (`User.js`)
| Field | Type | Notes |
|---|---|---|
| name | String ≤120 | |
| email | String ≤200, lowercase | **unique index** |
| passwordHash | String | bcrypt (12 rounds; 4 in tests); `select: false` |
| role | `owner` \| `accountant` \| `admin` | |
| businessId | ObjectId → Business | required unless `admin`; indexed |
| isActive | Boolean | false blocks login and existing tokens |
| tokenVersion | Number | in every JWT; incremented on logout / password change / reset / deactivation → revocation |
| passwordReset.tokenHash / expiresAt | String / Date | SHA-256 of the one-time token; `select: false`. Reset: 1 h, invite: 72 h |
| notificationPrefs.emailReminders | Boolean, default false | per-user email consent |
| lastLoginAt | Date | |

### businesses (`Business.js`)
`name`, `legalName`, `gstin` (uppercase), `stateCode` (first 2 GSTIN digits), `address`, `phone`, `email`, `ownerId`,
`settings.documentRetentionDays` (null = keep forever, else 30–3650), `settings.reminderEmailsEnabled` (default false, business-level consent).

### invoices (`Invoice.js`)
| Field | Notes |
|---|---|
| businessId, uploadedBy, vendorId | vendorId set on verification |
| status | `uploaded`, `processing`, `review_required`, `verified`, `failed`, `rejected` |
| document | `{provider: local\|cloudinary\|none, key, originalName, mimeType, size, sha256, purgedAt}` |
| extraction | `method` (`llm_vision`, `pdf_text`, `ocr`, `manual`), `model`, `confidence` (0–1), `fieldConfidence` (array of `{field, confidence}` — not a Map because field paths contain dots), `uncertainFields`, `warnings`, **`raw`** (original AI output, never edited), `documentText` (`select: false`, ≤200 000 chars, for RAG), `attempts`, `durationMs`, `error`, `startedAt`, `processedAt` |
| data | Current invoice content (AI output + human corrections), same shape as `extraction.raw` |
| correctedFields | Field paths where `data` differs from `extraction.raw` (`manual_entry` when there was no extraction) |
| validation | `status` (`pending`, `passed`, `warnings`, `errors`, `unavailable`), `issues[]` `{code, severity, category, field, message, expected, actual, difference}`, `checkedAt` |
| duplicate | `status` (`none`, `exact`, `possible`), `candidates[]` `{invoiceId, invoiceNumber, vendorName, score, matchedFields}`, `acknowledgedBy`, `acknowledgedAt` |
| amountPaid, paymentStatus, lastPaymentAt | Denormalised from payments; `paymentStatus` ∈ `unpaid`, `partially_paid`, `paid` (overdue is derived) |
| verifiedBy, verifiedAt, rejectedReason, notes, indexedAt | |
| virtual `balance` | `data.grandTotal − amountPaid` |

**Invoice data shape** (`data` and `extraction.raw`): `vendor` and `customer` `{name, gstin, address, email, phone}`,
`invoiceNumber`, `invoiceDate`, `dueDate`, `paymentTerms`, `poNumber`, `placeOfSupply`, `currency` (`INR`),
paise amounts `subtotal`, `discount`, `taxableValue`, `cgst`, `sgst`, `igst`, `cess`, `otherCharges`, `roundOff`,
`grandTotal`, and `items[]` `{description, hsnSac, quantity, unit, unitPrice, taxRate, taxableValue, lineTotal}`.

Indexes: `{businessId, status, createdAt:-1}`, `{businessId, data.invoiceDate:-1}`, `{businessId, data.dueDate, paymentStatus}`,
`{businessId, vendorId}`, `{businessId, data.invoiceNumber}`, `{businessId, document.sha256}`.

### vendors (`Vendor.js`)
`name`, `normalizedName` (for matching), `gstin`, `address`, `email`, `phone`.
Indexes: **unique** `{businessId, gstin}` (partial: only when gstin is a string), `{businessId, normalizedName}`.
Created/matched on verification: same GSTIN → else name similarity ≥ 0.9 without a conflicting GSTIN → else new.

### payments (`Payment.js`)
`invoiceId`, `vendorId`, `amount` (positive integer paise), `paidOn`, `method` (`bank_transfer`, `upi`, `cash`, `cheque`, `card`, `other`),
`reference`, `notes`, `recordedBy`. Indexes: `{businessId, paidOn:-1}`, `{businessId, invoiceId}`, `{businessId, vendorId}`.

### notifications (`Notification.js`)
`userId` (null = everyone in the business), `type` (`payment_due_soon`, `payment_due_tomorrow`, `payment_due_today`,
`payment_overdue`, `processing_failed`, `processing_complete`, `duplicate_detected`, `system`), `title`, `message`, `invoiceId`,
`dedupeKey`, `readBy[]`, `email {status: not_requested|pending|sent|failed|skipped, attempts, nextAttemptAt, lastError, sentAt, recipients}`.
Indexes: **unique** `{businessId, dedupeKey}` (partial), `{businessId, createdAt:-1}`, `{email.status, email.nextAttemptAt}`.

### conversations / chatmessages
Conversation: `businessId`, `userId`, `title`, `lastMessageAt`; index `{businessId, userId, lastMessageAt:-1}`. Private to the user.
ChatMessage: `conversationId`, `role` (`user`/`assistant`), `content` ≤8000, `intent`, `plan`, `data` (facts from the DB),
`sources[]` `{invoiceId, invoiceNumber, vendorName, invoiceDate, snippet, score}`, `meta {answerMode, planner, grounded, durationMs}`;
index `{businessId, conversationId, createdAt}`.

### invoicechunks (`InvoiceChunk.js`) — RAG store
`invoiceId`, `chunkIndex`, `kind` (`summary`, `items`, `document`), `text` ≤4000, `embedding` (768 numbers, optional), `embeddingModel`.
Indexes: `{businessId, invoiceId}`, **text index** on `text` (keyword fallback).
Rebuilt (delete + insert) when an invoice is verified or edited after verification; removed on reject/delete.
Chunks: 900 characters with 150 overlap.

Atlas Vector Search index (create in the Atlas UI on `invoicechunks`, name = `ATLAS_VECTOR_INDEX`, default `invoice_chunks_vector_index`):
```json
{ "fields": [
  { "type": "vector", "path": "embedding", "numDimensions": 768, "similarity": "cosine" },
  { "type": "filter", "path": "businessId" } ] }
```
*Not yet created or tested against a real Atlas cluster.*

### activitylogs (`ActivityLog.js`)
Append-only audit trail: `businessId`, `userId`, `action` (e.g. `invoice.verified`), `entityType`, `entityId`, `summary`, `meta`, `ip`.
Never stores secrets or document contents. Indexes: `{businessId, createdAt:-1}`, `{action, createdAt:-1}`.

### AiUsage (`aiusages`)
Counters for the AI reading limits: `_id` (`user:<id>:<minute>`, `business:<id>:<day>`, `app:<day>`), `count`, `expiresAt`
(TTL index: MongoDB deletes old counters by itself). No invoice data.

## Data lifecycle
| Event | Effect |
|---|---|
| Delete invoice | Removes invoice, its payments, chunks, notifications and the stored file |
| Delete business (owner, password + `"DELETE"`) | Removes all ten kinds of business data and stored files |
| Retention (`documentRetentionDays`) | Daily job deletes stored files older than N days and sets `document.purgedAt`; extracted data is kept as the accounting record |
| Delete own account (accountant) | Removes the user; their past activity remains attributed by id |

## Backups
Not configured by the application. On Atlas, use the cluster's backup feature (availability depends on the tier).
