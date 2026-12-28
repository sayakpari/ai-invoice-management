/**
 * Single source of truth for the main navigation.
 * The sidebar, the mobile menu, the top-bar page title and the router all read this list,
 * so adding a page means adding one entry here (plus its route).
 */
import {
  LayoutDashboard, FileText, Building2, IndianRupee, MessageSquareText, Bell, Settings,
} from 'lucide-react';

export const NAV_ITEMS = [
  {
    path: '/', label: 'Dashboard', icon: LayoutDashboard,
    description: 'Totals, overdue and upcoming payments, GST breakdown and trends for your verified invoices.',
    endpoints: ['GET /api/analytics/overview'],
  },
  {
    path: '/invoices', label: 'Invoices', icon: FileText,
    description: 'Upload invoices, review the AI extraction side by side with the document, verify or reject.',
    endpoints: ['GET /api/invoices', 'POST /api/invoices/upload', 'GET /api/invoices/{id}'],
  },
  {
    path: '/vendors', label: 'Vendors', icon: Building2,
    description: 'Suppliers created from verified invoices, with amounts invoiced, paid and outstanding.',
    endpoints: ['GET /api/vendors'],
  },
  {
    path: '/payments', label: 'Payments', icon: IndianRupee,
    description: 'Record full or partial payments and review payment history.',
    endpoints: ['GET /api/payments', 'POST /api/payments'],
  },
  {
    path: '/assistant', label: 'AI Assistant', icon: MessageSquareText,
    description: 'Ask questions such as "How much do I owe Sharma Traders?" — answered from your own data.',
    endpoints: ['POST /api/ai/chat'],
  },
  {
    path: '/notifications', label: 'Notifications', icon: Bell,
    description: 'Due-date reminders, processing failures and duplicate warnings.',
    endpoints: ['GET /api/notifications'],
  },
  {
    path: '/settings', label: 'Settings', icon: Settings,
    description: 'Business profile, GSTIN, reminder emails, document retention and team members.',
    endpoints: ['GET /api/business/profile', 'GET /api/business/team'],
  },
];

/** Find the navigation entry for a URL path (exact match; "/" only matches the dashboard). */
export function findNavItem(pathname) {
  return NAV_ITEMS.find((item) => (item.path === '/' ? pathname === '/' : pathname === item.path || pathname.startsWith(`${item.path}/`)));
}
