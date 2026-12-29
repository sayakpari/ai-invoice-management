'use strict';
/**
 * Demo data with FICTIONAL companies only, for a local demo.
 *
 *   DEMO_PASSWORD='<choose one>' npm run seed:demo            # first time
 *   DEMO_PASSWORD='<choose one>' npm run seed:demo -- --reset # remove the previous demo data and recreate it
 *
 * Creates two businesses (to show that each only sees its own data), an owner and an accountant, 11 invoices
 * across 6 months (paid, part paid, unpaid, overdue, due soon, awaiting review, rejected), vendors, payments
 * and the reminder notifications. Everything goes through the app's own services, so totals, vendors and
 * payment statuses are computed exactly as for real data. Each invoice is checked by the AI service's real GST
 * validation rules (start the AI service first; otherwise the seed says how many could not be checked).
 *
 * Safety:
 *  - refuses NODE_ENV=production, and any MongoDB that is not on this machine unless --allow-remote is given;
 *  - refuses cloud file storage unless --allow-remote (it would upload the demo PDFs);
 *  - only ever deletes data belonging to the demo accounts (emails ending in @demo.invalid).
 * The password comes from DEMO_PASSWORD and is never printed.
 *
 * With --allow-remote the DEMO_PASSWORD is only for the accountant, because the live sign-in page publishes it. The two
 * demo owners can delete things, so they get DEMO_OWNER_PASSWORD, or a random password nobody knows if it is not set.
 */
const crypto = require('crypto');
const env = require('../src/config/env');
const { Business, User, Invoice, Vendor, Payment, Notification, ActivityLog, Conversation, ChatMessage, InvoiceChunk } = require('../src/models');
const authService = require('../src/services/authService');
const invoiceService = require('../src/services/invoiceService');
const paymentService = require('../src/services/paymentService');
const teamService = require('../src/services/teamService');
const storage = require('../src/services/storageService');
const reminderJob = require('../src/jobs/reminderJob');
const { todayIST, addDays, toDateOnlyString, toDisplayDate } = require('../src/utils/dates');
const { DEMO_DOMAIN } = require('../src/utils/demo');
const { simplePdf } = require('./lib/simplePdf');

const DEMO = {
  owner: { name: 'Kavya Demo', email: `owner${DEMO_DOMAIN}` },
  accountant: { name: 'Arjun Demo', email: `accountant${DEMO_DOMAIN}` },
  other: { name: 'Rohan Demo', email: `other${DEMO_DOMAIN}` },
};
const BUSINESS_1 = { name: 'Kavya Kitchenware (Demo)', gstin: '27BUYRG0007G1ZK' }; // Maharashtra
const BUSINESS_2 = { name: 'Rohan Electricals (Demo)', gstin: '33MOCKE0005E1Z0' }; // Tamil Nadu

// Fictional suppliers (invented GSTINs with a valid checksum; same ones as ai-service/evaluation).
const V = {
  paper: { name: 'Fictional Paper Supplies', gstin: '27FICTA0001A1ZA', address: 'Imaginary Industrial Estate, Pune, Maharashtra' },
  circuits: { name: 'Sample Circuit Works', gstin: '29SAMPC0003C1Z0', address: 'Pretend Tech Park, Bengaluru, Karnataka' },
  textiles: { name: 'Not-Real Textiles', gstin: '24NOTRD0004D1Z7', address: 'Make-Believe Textile Market, Surat, Gujarat' },
  catering: { name: 'Demo Catering Services', gstin: '27DEMOB0002B1ZH', address: 'Invented Lane, Mumbai, Maharashtra' },
  drinks: { name: 'Pretend Beverages', gstin: '07TESTF0006F1Z7', address: 'Imaginary Food Park, New Delhi, Delhi' },
};

/**
 * The demo invoices. ageDays = how long ago it was issued; due 30 days after issue.
 * pay = amount paid in rupees ('full' = whole balance). state: verified (default) | review | rejected.
 */
const INVOICES_1 = [
  { v: 'paper', no: 'FPS/D/101', ageDays: 160, item: ['A4 copier paper (ream)', '4802', 50, 300], rate: 18, pay: 'full' },
  { v: 'circuits', no: 'SCW-D-201', ageDays: 130, item: ['Network switch 24-port', '8517', 2, 18500], rate: 18, pay: 'full' },
  { v: 'textiles', no: 'NRT/D/301', ageDays: 100, item: ['Cotton kitchen towels (dozen)', '6302', 110, 200], rate: 5, pay: 10000 },
  { v: 'paper', no: 'FPS/D/099', ageDays: 90, item: ['Printed cartons', '4819', 200, 45], rate: 18, state: 'rejected', reason: 'Addressed to another company (demo)' },
  { v: 'catering', no: 'DCS-D-401', ageDays: 70, item: ['Staff lunch catering', '996334', 40, 210], rate: 5, pay: 'full' },
  { v: 'drinks', no: 'PB/D/501', ageDays: 50, item: ['Aerated drink (case of 24)', '2202', 60, 480], rate: 28, cessRate: 12 },
  { v: 'paper', no: 'FPS/D/102', ageDays: 40, item: ['Thermal billing rolls', '4811', 190, 50], rate: 18 },
  { v: 'circuits', no: 'SCW-D-202', ageDays: 27, item: ['Barcode scanners', '8471', 8, 6500], rate: 18, pay: 20000 },
  { v: 'catering', no: 'DCS-D-402', ageDays: 10, item: ['Festival event catering', '996334', 30, 210], rate: 5 },
  { v: 'textiles', no: 'NRT/D/302', ageDays: 5, item: ['Aprons (printed)', '6211', 80, 150], rate: 5, state: 'review' },
  { v: 'drinks', no: 'PB/D/502', ageDays: 2, item: ['Mineral water (case of 12)', '2201', 40, 160], rate: 18, state: 'review' },
];
const INVOICES_2 = [
  { v: 'circuits', no: 'SCW-R-901', ageDays: 45, item: ['LED panel lights', '9405', 100, 650], rate: 18, pay: 'full' },
  { v: 'circuits', no: 'SCW-R-902', ageDays: 12, item: ['Copper wire (90 m coil)', '8544', 20, 2400], rate: 18 },
];

const STATE_NAMES = { 27: 'Maharashtra', 33: 'Tamil Nadu' };
const paise = (rupees) => Math.round(rupees * 100);
const pct = (base, rate) => Math.round((base * rate) / 100);

/** Invoice data in the API's canonical shape (paise, UTC-midnight dates). Intra-state = CGST+SGST, else IGST. */
function buildInvoice(spec, business, today) {
  const vendor = V[spec.v];
  const [description, hsnSac, quantity, unitRupees] = spec.item;
  const taxable = paise(quantity * unitRupees);
  const intra = vendor.gstin.slice(0, 2) === business.gstin.slice(0, 2);
  const tax = pct(taxable, spec.rate);
  const cgst = intra ? Math.round(tax / 2) : null;
  const sgst = intra ? tax - cgst : null;
  const igst = intra ? null : tax;
  const cess = spec.cessRate ? pct(taxable, spec.cessRate) : null;
  const grandTotal = taxable + (cgst || 0) + (sgst || 0) + (igst || 0) + (cess || 0);
  const invoiceDate = addDays(today, -spec.ageDays);
  return {
    vendor: { name: vendor.name, gstin: vendor.gstin, address: vendor.address },
    customer: { name: business.name, gstin: business.gstin },
    invoiceNumber: spec.no,
    invoiceDate,
    dueDate: addDays(invoiceDate, 30),
    paymentTerms: 'Net 30',
    placeOfSupply: `${STATE_NAMES[business.gstin.slice(0, 2)] || 'State'} (${business.gstin.slice(0, 2)})`,
    subtotal: taxable,
    taxableValue: taxable,
    cgst, sgst, igst, cess,
    grandTotal,
    items: [{ description, hsnSac, quantity, unit: 'nos', unitPrice: paise(unitRupees), taxRate: spec.rate, taxableValue: taxable, lineTotal: taxable + tax + (cess || 0) }],
  };
}

function documentFor(data) {
  const rs = (p) => (p == null ? '-' : `Rs. ${(p / 100).toFixed(2)}`);
  const it = data.items[0];
  return simplePdf([
    data.vendor.name,
    'FICTIONAL DEMO INVOICE - not a real business or invoice',
    data.vendor.address,
    `GSTIN: ${data.vendor.gstin}`,
    'TAX INVOICE',
    `Invoice No: ${data.invoiceNumber}`,
    `Invoice Date: ${toDisplayDate(data.invoiceDate)}`,
    `Due Date: ${toDisplayDate(data.dueDate)}`,
    'Bill To:',
    data.customer.name,
    `GSTIN: ${data.customer.gstin}`,
    `${it.description}  HSN/SAC ${it.hsnSac}  Qty ${it.quantity} x ${rs(it.unitPrice)} = ${rs(it.taxableValue)}`,
    `Taxable Value: ${rs(data.taxableValue)}`,
    ...(data.cgst != null ? [`CGST @ ${it.taxRate / 2}%: ${rs(data.cgst)}`, `SGST @ ${it.taxRate / 2}%: ${rs(data.sgst)}`] : [`IGST @ ${it.taxRate}%: ${rs(data.igst)}`]),
    ...(data.cess != null ? [`Cess: ${rs(data.cess)}`] : []),
    `Grand Total: ${rs(data.grandTotal)}`,
  ]);
}

/** Refuse anything that could touch real data. Returns a list of reasons (empty = OK). */
function checkTarget({ nodeEnv, mongoUri, storageDriver }, { allowRemote = false } = {}) {
  const problems = [];
  if (nodeEnv === 'production') problems.push('NODE_ENV is production: demo data is never written to production.');
  if (!mongoUri) problems.push('MONGODB_URI is not set.');
  else if (!allowRemote) {
    const host = (/^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/:,?]+)/.exec(mongoUri) || [])[1] || '';
    if (mongoUri.startsWith('mongodb+srv://') || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
      problems.push(`MONGODB_URI points to "${host || 'an unknown host'}", not this machine. Use a local database, or pass --allow-remote if you are sure it holds no real data.`);
    }
  }
  if (storageDriver !== 'local' && !allowRemote) problems.push(`STORAGE_DRIVER is "${storageDriver}": the demo PDFs would be uploaded. Use local storage, or pass --allow-remote.`);
  return problems;
}

function checkPassword(pw) {
  if (!pw) return 'Set DEMO_PASSWORD (the password for the demo accounts; it is not printed).';
  if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'DEMO_PASSWORD needs at least 8 characters with a letter and a number.';
  return null;
}

/** Password for the two demo owners: never the published one on a remote database. */
function ownerPasswordFor({ password, ownerPassword, allowRemote }) {
  if (!allowRemote) return ownerPassword || password;
  if (ownerPassword && ownerPassword === password) throw new Error('DEMO_OWNER_PASSWORD must differ from DEMO_PASSWORD, which is public on the live site.');
  return ownerPassword || `${crypto.randomBytes(24).toString('hex')}aA1`;
}

/** Delete ONLY the demo accounts' businesses and everything scoped to them. */
async function removeDemo() {
  const users = await User.find({ email: { $regex: `${DEMO_DOMAIN.replace('.', '\\.')}$` } }).select('businessId').lean();
  const businessIds = [...new Set(users.map((u) => String(u.businessId)).filter((id) => id && id !== 'null'))];
  const docs = await Invoice.find({ businessId: { $in: businessIds } }).select('document').lean();
  for (const d of docs) {
    if (d.document?.key && d.document.provider !== 'none') await storage.remove(d.document.provider, d.document.key).catch(() => {});
  }
  const scoped = { businessId: { $in: businessIds } };
  await Promise.all([Invoice, Vendor, Payment, Notification, ActivityLog, Conversation, ChatMessage, InvoiceChunk].map((M) => M.deleteMany(scoped)));
  await User.deleteMany({ $or: [{ _id: { $in: users.map((u) => u._id) } }, scoped] });
  await Business.deleteMany({ _id: { $in: businessIds } });
  return { businesses: businessIds.length };
}

async function createInvoices(owner, business, specs, today) {
  const user = { id: String(owner._id), businessId: business._id, role: 'owner', email: owner.email };
  const ctx = { user };
  const counts = { verified: 0, review: 0, rejected: 0, payments: 0, validation: {} };
  for (const spec of specs) {
    const data = buildInvoice(spec, business, today);
    const pdf = documentFor(data);
    const stored = await storage.save(pdf, { businessId: String(business._id), mimeType: 'application/pdf' });
    const inv = await Invoice.create({
      businessId: business._id,
      uploadedBy: owner._id,
      status: 'review_required',
      document: { ...stored, originalName: `${spec.no.replace(/[^\w-]+/g, '_')}.pdf`, mimeType: 'application/pdf', size: pdf.length, sha256: storage.sha256(pdf) },
      extraction: { method: 'manual', warnings: ['Demo data: entered by the seed script, not read by AI'], processedAt: new Date() },
      data,
      validation: { status: 'pending', issues: [], checkedAt: null },
      notes: 'Fictional demo invoice',
    });
    // Same GST checks as a real upload (AI service /v1/validate); 'unavailable' only if it cannot be reached.
    await invoiceService.runValidation(inv);
    await inv.save();
    counts.validation[inv.validation.status] = (counts.validation[inv.validation.status] || 0) + 1;
    if (spec.state === 'review') { counts.review += 1; continue; }
    if (spec.state === 'rejected') {
      await invoiceService.reject(user, inv._id, { reason: spec.reason }, ctx);
      counts.rejected += 1;
      continue;
    }
    // acknowledgeUnavailable: without the AI service the seed still works; it reports the unchecked invoices at the end.
    await invoiceService.verify(user, inv._id, { acknowledgeDuplicate: true, acknowledgeValidation: true, acknowledgeUnavailable: true }, ctx);
    counts.verified += 1;
    if (spec.pay) {
      const amount = spec.pay === 'full' ? data.grandTotal : paise(spec.pay);
      const paidOn = toDateOnlyString(addDays(data.invoiceDate, spec.pay === 'full' ? 20 : 12));
      await paymentService.create(user, { invoiceId: String(inv._id), amount, paidOn, method: spec.pay === 'full' ? 'bank_transfer' : 'upi', reference: `DEMO-${spec.no}` }, ctx);
      counts.payments += 1;
    }
  }
  return counts;
}

/** Create the demo. Assumes mongoose is connected. Returns a summary (no secrets). */
async function seedDemo({ password, ownerPassword = password, reset = false, now = new Date() }) {
  const pwProblem = checkPassword(password) || checkPassword(ownerPassword);
  if (pwProblem) throw new Error(pwProblem);
  const existing = await User.exists({ email: DEMO.owner.email });
  if (existing && !reset) throw new Error('Demo data already exists. Run again with --reset to replace it.');
  if (reset) await removeDemo();

  const today = todayIST(now);
  const one = await authService.register({ name: DEMO.owner.name, email: DEMO.owner.email, password: ownerPassword, businessName: BUSINESS_1.name, gstin: BUSINESS_1.gstin }, {});
  const two = await authService.register({ name: DEMO.other.name, email: DEMO.other.email, password: ownerPassword, businessName: BUSINESS_2.name, gstin: BUSINESS_2.gstin }, {});
  const b1 = await Business.findById(one.business.id);
  const b2 = await Business.findById(two.business.id);
  const owner1 = await User.findById(one.user.id);
  const owner2 = await User.findById(two.user.id);

  // Accountant in business 1. Invite creates the account; the password is then set directly.
  const ownerCtx = { user: { id: String(owner1._id), businessId: b1._id, role: 'owner' }, businessName: b1.name };
  const invited = await teamService.invite(b1._id, { name: DEMO.accountant.name, email: DEMO.accountant.email, role: 'accountant' }, ownerCtx);
  await User.updateOne({ _id: invited.user.id }, { $set: { passwordHash: await authService.hashPassword(password) } });

  const c1 = await createInvoices(owner1, b1, INVOICES_1, today);
  const c2 = await createInvoices(owner2, b2, INVOICES_2, today);
  // Only the two demo businesses: never create reminders for anyone else's data.
  const demoIds = [b1._id, b2._id];
  const reminders = { reminders: await reminderJob.createReminders(now, demoIds), gstReminders: await reminderJob.createGstFilingReminders(now, demoIds) };

  return {
    businesses: [{ name: b1.name, ...c1 }, { name: b2.name, ...c2 }],
    logins: [DEMO.owner.email, DEMO.accountant.email, DEMO.other.email],
    vendors: await Vendor.countDocuments({ businessId: { $in: [b1._id, b2._id] } }),
    notifications: await Notification.countDocuments({ businessId: { $in: [b1._id, b2._id] } }),
    reminderRun: Object.keys(reminders),
    validation: [c1, c2].reduce((acc, c) => { for (const [k, n] of Object.entries(c.validation)) acc[k] = (acc[k] || 0) + n; return acc; }, {}),
  };
}

async function main(argv = process.argv.slice(2)) {
  const allowRemote = argv.includes('--allow-remote');
  const problems = checkTarget({ nodeEnv: env.NODE_ENV, mongoUri: env.MONGODB_URI, storageDriver: env.STORAGE_DRIVER }, { allowRemote });
  const pwProblem = checkPassword(process.env.DEMO_PASSWORD);
  if (pwProblem) problems.push(pwProblem);
  if (problems.length) {
    console.error(`Demo seed refused:\n- ${problems.join('\n- ')}`);
    process.exitCode = 1;
    return;
  }
  const { connectDB, disconnectDB } = require('../src/config/db');
  await connectDB(env.MONGODB_URI);
  try {
    const ownerPassword = ownerPasswordFor({ password: process.env.DEMO_PASSWORD, ownerPassword: process.env.DEMO_OWNER_PASSWORD, allowRemote });
    const summary = await seedDemo({ password: process.env.DEMO_PASSWORD, ownerPassword, reset: argv.includes('--reset') });
    console.log('Demo data created (fictional companies only):');
    for (const b of summary.businesses) console.log(`  ${b.name}: ${b.verified} verified, ${b.review} awaiting review, ${b.rejected} rejected, ${b.payments} payments`);
    console.log(`  ${summary.vendors} vendors, ${summary.notifications} notifications`);
    console.log(`  GST validation: ${Object.entries(summary.validation).map(([k, n]) => `${n} ${k}`).join(', ')}`);
    if (summary.validation.unavailable) {
      console.log(`  WARNING: ${summary.validation.unavailable} invoices could not be checked because the AI service at ${env.AI_SERVICE_URL} did not answer. Start it and run again with --reset.`);
    }
    if (allowRemote) {
      console.log(`Sign in with ${DEMO.accountant.email} and the DEMO_PASSWORD you chose.`);
      console.log(`The demo owners have ${process.env.DEMO_OWNER_PASSWORD ? 'your DEMO_OWNER_PASSWORD' : 'a random password nobody knows (set DEMO_OWNER_PASSWORD to choose one)'}.`);
    } else {
      console.log(`Sign in with ${summary.logins.join(', ')} and the DEMO_PASSWORD you chose.`);
    }
  } finally {
    await disconnectDB();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`Demo seed failed: ${e.message}`);
    process.exitCode = 1;
  });
}

module.exports = { seedDemo, removeDemo, checkTarget, checkPassword, ownerPasswordFor, buildInvoice, DEMO, INVOICES_1, INVOICES_2 };
