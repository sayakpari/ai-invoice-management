# Software Requirements Specification

AI Invoice Intelligence & Management Platform — version as of 2026-12-28.

## 1. Purpose and scope
A web application for Indian small and medium businesses to digitise supplier invoices, check them for GST
arithmetic and compliance issues, track payments and due dates, and ask questions about their payables in plain
language. It is a portfolio project; all sample data is synthetic.

**Out of scope:** filing GST returns, official GSTIN verification against the GST portal, sales invoicing,
accounting ledgers, bank integrations.

## 2. Users
| Role | Description |
|---|---|
| Owner | Registers the business; full access including team, deletion and settings |
| Accountant | Day-to-day work: upload, review, verify, payments, assistant; cannot delete invoices/payments or manage the team |
| Platform admin | Operates the platform; sees accounts, failures, health and activity metadata; no access to business financial data |

## 3. Status legend
| Mark | Meaning |
|---|---|
| ✅ Tested | Implemented and covered by automated tests that pass |
| 🟡 Implemented, untested | Code exists; not verified against the real external service |
| ⬜ Planned | Not implemented |

## 4. Functional requirements

### FR-1 Accounts and access
| ID | Requirement | Status |
|---|---|---|
| FR-1.1 | Register a business with its owner (name, email, password, business name, optional GSTIN with checksum validation) | ✅ |
| FR-1.2 | Log in / log out everywhere; change password; reset forgotten password by email link; say so when email is not set up | ✅ (email delivery 🟡) |
| FR-1.3 | Owners invite team members as owner or accountant; change role, deactivate, remove; keep at least one owner | ✅ (invite email 🟡; link returned when SMTP is absent) |
| FR-1.4 | Role-based permissions per the matrix in `SECURITY.md` | ✅ |
| FR-1.5 | A user can never see or change another business's data | ✅ |
| FR-1.6 | Platform admin: list/disable users, view failures, activity and health, run jobs | ✅ |
| FR-1.7 | Delete own account (accountant) or the whole business (owner, with password + confirmation) | ✅ |

### FR-2 Invoice upload and documents
| ID | Requirement | Status |
|---|---|---|
| FR-2.1 | Upload PDF, JPG, JPEG, PNG up to 10 MB; reject other or disguised files | ✅ |
| FR-2.2 | Store originals privately; serve only to authorised users of the same business | ✅ local storage · 🟡 Cloudinary |
| FR-2.3 | Process in the background and show status (`uploaded` → `processing` → `review_required` / `failed`) | ✅ |
| FR-2.4 | Retry failed processing; enter data manually after failure | ✅ |
| FR-2.4b | Limit AI reading per user per minute, per business per day and for the whole app per day; over a limit, keep the file and allow manual entry | ✅ |
| FR-2.4a | Recover invoices whose processing was interrupted by a server restart, without disturbing live jobs | ✅ |
| FR-2.5 | Search, filter (status, payment status, vendor, dates, amounts) and sort invoices with pagination | ✅ |
| FR-2.6 | Optional retention period after which stored originals are deleted but data kept | ✅ |

### FR-3 AI extraction
| ID | Requirement | Status |
|---|---|---|
| FR-3.1 | Extract vendor/customer details, invoice number, dates, terms, PO, place of supply, amounts, taxes and line items | ✅ via PDF text layer · ✅ via Gemini vision on 5 made-up bills |
| FR-3.2 | Validate model output against a schema; never invent missing values | ✅ |
| FR-3.3 | Per-field confidence and a list of uncertain fields | ✅ |
| FR-3.4 | Keep the original extraction separate from user corrections and record which fields were corrected | ✅ |
| FR-3.5 | Fallbacks: PDF text layer, then OCR for scans | ✅ PDF text · 🟡 OCR (Tesseract not installed; wiring tested with a stub) |
| FR-3.6 | Require human verification before data counts anywhere | ✅ |
| FR-3.7 | Report extraction method, duration and (if prices configured) cost | ✅ method/duration · 🟡 cost (needs Gemini) |

### FR-4 GST validation
| ID | Requirement | Status |
|---|---|---|
| FR-4.1 | Arithmetic checks: line amounts, items vs taxable value, tax amounts vs rates, CGST = SGST, grand total with rounding tolerance | ✅ |
| FR-4.2 | Compliance indicators: GSTIN format/checksum, intra- vs inter-state tax type, mixed tax types, non-standard rates, buyer GSTIN mismatch | ✅ |
| FR-4.3 | Separate arithmetic errors from compliance indicators and data-quality issues; show expected/actual/difference | ✅ |
| FR-4.4 | Never claim official GSTIN verification | ✅ (disclaimer) |
| FR-4.5 | Re-validate after every correction | ✅ |
| FR-4.6 | Never skip the GST check silently: run it again on verify, and ask for confirmation if it still cannot run | ✅ |
| FR-4.7 | Ask for confirmation, and log it, when an edit causes GST errors on a verified invoice | ✅ |

### FR-5 Duplicate detection
| ID | Requirement | Status |
|---|---|---|
| FR-5.1 | Exact duplicates: identical file, or same vendor + invoice number | ✅ |
| FR-5.2 | Possible duplicates: weighted similarity of number, vendor, amount, date (threshold 0.75) | ✅ |
| FR-5.3 | Warn and require acknowledgement before verifying; never delete automatically | ✅ |

### FR-6 Vendors and payments
| ID | Requirement | Status |
|---|---|---|
| FR-6.1 | Create/match vendors automatically on verification (GSTIN, then similar name) | ✅ |
| FR-6.2 | Per-vendor totals: invoiced, paid, outstanding, overdue count | ✅ |
| FR-6.3 | Record full or partial payments in integer paise; prevent over-payment, including concurrent requests | ✅ |
| FR-6.4 | Derive overdue status from due date and balance | ✅ |
| FR-6.5 | Owners can delete a mistaken payment, restoring the balance | ✅ |

### FR-7 Assistant
| ID | Requirement | Status |
|---|---|---|
| FR-7.1 | Answer questions about outstanding amounts, overdue and upcoming payments, spend, GST, vendors, payments and specific invoices | ✅ rule-based planner · ✅ Gemini planner, checked with 3 questions |
| FR-7.2 | All figures come from database aggregations, scoped to the user's business | ✅ |
| FR-7.3 | Semantic search over invoice content | 🟡 Gemini embeddings + Atlas / local cosine · ✅ keyword fallback and local cosine with test vectors |
| FR-7.4 | Show sources (invoice references) for answers | ✅ |
| FR-7.5 | Refuse to invent figures; say when nothing was found | ✅ |
| FR-7.6 | Resist prompt injection from documents and questions | ✅ controls tested with a fake LLM · 🟡 real model behaviour |
| FR-7.7 | Keep conversation history private to the user | ✅ |

### FR-8 Dashboard and analytics
| ID | Requirement | Status |
|---|---|---|
| FR-8.1 | Cards: total invoiced, paid, outstanding, overdue, due this week, pending review, processing, failed | ✅ API |
| FR-8.2 | Monthly series, GST breakdown (total and this month), top vendors, upcoming and overdue lists, recent activity | ✅ API |
| FR-8.3 | Charts and dashboard UI | ✅ |

### FR-9 Notifications and reminders
| ID | Requirement | Status |
|---|---|---|
| FR-9.1 | In-app notifications for due in 3 days / 1 day / today / overdue, processing failures and duplicates | ✅ |
| FR-9.2 | Never create the same reminder twice, even with overlapping job runs | ✅ |
| FR-9.3 | Email reminders only with business opt-in and user opt-in; retry with backoff (max 3) | ✅ logic with stubbed transport · 🟡 real SMTP |

### FR-10 User interface
| ID | Requirement | Status |
|---|---|---|
| FR-10.1 | Responsive React app: auth, dashboard, invoice list/upload/review side-by-side, vendors, payments, assistant, notifications, settings, team | ✅ |
| FR-10.2 | Screens for the platform admin (the API exists) | ⬜ |

## 5. Non-functional requirements
| ID | Requirement | Status |
|---|---|---|
| NFR-1 | Money stored and computed as integer paise; no floating-point totals | ✅ |
| NFR-2 | Every error has a stable code and a human-readable message; no stack traces in production | ✅ |
| NFR-3 | Secrets only from environment variables; none committed | ✅ (scanned) |
| NFR-4 | Works without paid AI services (degraded but honest) | ✅ |
| NFR-5 | API documented in OpenAPI and checked against the code | ✅ |
| NFR-6 | Automated tests for backend, AI service and the contract between them | ✅ 172 backend, 130 AI service, 153 frontend; 19 integration checks |
| NFR-7 | Extraction quality measured on 30–50 synthetic invoices | ⬜ 5 so far (`AI_EVALUATION.md`) |
| NFR-8 | Deployed on Vercel (frontend), Render (backend, AI service) and MongoDB Atlas | ⬜ (`DEPLOYMENT.md`) |
| NFR-9 | Upload response within a few seconds; extraction asynchronous | ✅ design · performance not measured |

## 6. Constraints and assumptions
- Indian GST context: GSTIN structure and state codes, CGST/SGST/IGST/cess, INR, IST dates, day-first date parsing.
- External services (Gemini, Atlas, Cloudinary, SMTP) require accounts supplied by the project owner; free tiers have
  limits and terms that change — check current terms before enabling.
- Real customer documents must not be used during development.
