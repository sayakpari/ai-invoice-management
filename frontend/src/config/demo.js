/**
 * The shared demo login behind "Try the demo". Its password is PUBLIC on purpose (everything here ships to the browser),
 * so it must never be used anywhere else. The backend limits demo accounts (backend/src/middleware/demo.js).
 * Empty password = the button is hidden.
 */
export const DEMO_LOGIN = { email: 'accountant@demo.invalid', password: 'DemoInvoice2026' };

export const DEMO_NOTE = 'Demo account, fictional data. Do not upload real invoices.';

export const isDemoUser = (user) => Boolean(user?.email?.toLowerCase().endsWith('@demo.invalid'));
