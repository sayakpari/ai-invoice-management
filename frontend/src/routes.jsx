import AppLayout from './layouts/AppLayout';
import NotFoundPage from './pages/NotFoundPage';
import RouteErrorPage from './pages/RouteErrorPage';
import LoginPage from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';
import ForgotPasswordPage from './pages/auth/ForgotPasswordPage';
import ResetPasswordPage from './pages/auth/ResetPasswordPage';
import { RequireAuth, PublicOnlyRoute } from './auth/RouteGuards';
import { NAV_ITEMS } from './config/navigation';
import InvoicesPage from './pages/invoices/InvoicesPage';
import InvoiceReviewPage from './pages/invoices/InvoiceReviewPage';
import DashboardPage from './pages/dashboard/DashboardPage';
import VendorsPage from './pages/vendors/VendorsPage';
import VendorDetailPage from './pages/vendors/VendorDetailPage';
import PaymentsPage from './pages/payments/PaymentsPage';
import AssistantPage from './pages/assistant/AssistantPage';
import NotificationsPage from './pages/notifications/NotificationsPage';
import SettingsPage from './pages/settings/SettingsPage';

/** The screen for each navigation entry. Every entry must have one (checked below): no placeholders. */
const PAGES = {
  '/': <DashboardPage />,
  '/invoices': <InvoicesPage />,
  '/vendors': <VendorsPage />,
  '/payments': <PaymentsPage />,
  '/assistant': <AssistantPage />,
  '/notifications': <NotificationsPage />,
  '/settings': <SettingsPage />,
};
const missing = NAV_ITEMS.filter((item) => !PAGES[item.path]).map((item) => item.path);
if (missing.length) throw new Error(`Navigation entries without a screen: ${missing.join(', ')}`);

/**
 * Route table (React Router "data router" style: plain objects).
 * Exported separately from main.jsx so tests can render the same routes in memory.
 *
 *   /login, /register, /forgot-password → only for signed-out users (PublicOnlyRoute)
 *   /reset-password        → emailed reset / invite link, open to everyone
 *   everything else        → only for signed-in users (RequireAuth), inside the app shell
 *
 * Route objects without a `path` are "layout routes": they wrap their children without
 * adding to the URL.
 */
export const routes = [
  {
    errorElement: <RouteErrorPage />,
    children: [
      {
        element: <PublicOnlyRoute />,
        children: [
          { path: '/login', element: <LoginPage /> },
          { path: '/register', element: <RegisterPage /> },
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
        ],
      },
      // Opened from an emailed link: works whether or not someone is signed in in this tab.
      { path: '/reset-password', element: <ResetPasswordPage /> },
      {
        element: <RequireAuth />,
        children: [
          {
            path: '/',
            element: <AppLayout />,
            children: [
              ...NAV_ITEMS.map((item) => {
                const element = PAGES[item.path];
                return item.path === '/' ? { index: true, element } : { path: item.path.slice(1), element };
              }),
              { path: 'invoices/:id', element: <InvoiceReviewPage /> },
              { path: 'vendors/:id', element: <VendorDetailPage /> },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
];
