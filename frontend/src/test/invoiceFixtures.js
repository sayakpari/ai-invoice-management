/**
 * TEST-ONLY invoice data in the exact shapes the backend returns
 * (backend/src/services/invoiceService.js → serializeSummary / serializeDetail). Amounts in paise.
 */
let seq = 0;

export function invoiceData(overrides = {}) {
  return {
    vendor: { name: 'Sharma Traders', gstin: '27AAPFU0939F1ZV', address: 'Pune, Maharashtra', email: null, phone: null },
    customer: { name: 'Asha Stores', gstin: null, address: null, email: null, phone: null },
    invoiceNumber: 'ST/2026/001',
    invoiceDate: '2026-11-01',
    dueDate: '2026-12-01',
    paymentTerms: 'Net 30',
    poNumber: null,
    placeOfSupply: 'Maharashtra (27)',
    currency: 'INR',
    subtotal: 1000000,
    discount: null,
    taxableValue: 1000000,
    cgst: 90000,
    sgst: 90000,
    igst: null,
    cess: null,
    otherCharges: null,
    roundOff: null,
    grandTotal: 1180000,
    items: [{ description: 'Steel rods 12mm', hsnSac: '7214', quantity: 100, unit: 'kg', unitPrice: 10000, taxRate: 18, taxableValue: 1000000, lineTotal: 1180000 }],
    ...overrides,
  };
}

export function invoiceSummary(overrides = {}) {
  seq += 1;
  const id = overrides.id || `inv${seq}`;
  return {
    id,
    status: 'review_required',
    invoiceNumber: `ST/2026/${String(seq).padStart(3, '0')}`,
    vendorName: 'Sharma Traders',
    vendorGstin: '27AAPFU0939F1ZV',
    vendorId: null,
    invoiceDate: '2026-11-01T00:00:00.000Z',
    dueDate: '2026-12-01T00:00:00.000Z',
    grandTotal: 1180000,
    amountPaid: 0,
    balance: 1180000,
    paymentStatus: null,
    validationStatus: 'passed',
    duplicateStatus: 'none',
    confidence: 0.93,
    document: { originalName: `invoice-${seq}.pdf`, mimeType: 'application/pdf', size: 52000, available: true },
    createdAt: '2026-12-20T04:00:00.000Z',
    updatedAt: '2026-12-20T04:00:00.000Z',
    ...overrides,
  };
}

export function invoiceDetail(overrides = {}) {
  const { data: dataOverrides, extraction, validation, duplicate, ...rest } = overrides;
  const data = invoiceData(dataOverrides);
  return {
    ...invoiceSummary({ invoiceNumber: data.invoiceNumber, vendorName: data.vendor.name, grandTotal: data.grandTotal, ...rest }),
    version: 1,
    data,
    extraction: {
      method: 'llm_vision', model: 'gemini-2.5-flash (v3)', confidence: 0.93,
      fieldConfidence: { invoiceNumber: 0.98, grandTotal: 0.97, 'vendor.name': 0.95, 'vendor.gstin': 0.9 },
      uncertainFields: [], warnings: [], raw: data, attempts: 1, durationMs: 4200, error: null, processedAt: '2026-12-20T04:00:05.000Z',
      ...extraction,
    },
    correctedFields: [],
    validation: { status: 'passed', issues: [], checkedAt: '2026-12-20T04:00:05.000Z', ...validation },
    duplicate: { status: 'none', candidates: [], acknowledgedAt: null, ...duplicate },
    verifiedAt: null,
    rejectedReason: null,
    notes: null,
    payments: [],
    ...rest,
  };
}

/** GET /invoices handler over an in-memory list (status + search filters, pagination like the backend). */
export function listHandler(all) {
  return ({ params }) => {
    let items = typeof all === 'function' ? all() : all;
    if (params.status) items = items.filter((i) => i.status === params.status);
    if (params.search) {
      const q = params.search.toLowerCase();
      items = items.filter((i) => `${i.invoiceNumber} ${i.vendorName} ${i.vendorGstin}`.toLowerCase().includes(q));
    }
    const page = Number(params.page || 1);
    const limit = Number(params.limit || 20);
    return {
      status: 200,
      data: { items: items.slice((page - 1) * limit, page * limit), pagination: { page, limit, total: items.length, pages: Math.ceil(items.length / limit) } },
    };
  };
}
