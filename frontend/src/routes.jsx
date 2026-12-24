import AppLayout from './layouts/AppLayout';
import PlannedPage from './pages/PlannedPage';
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

/** Screens that are built. Any navigation entry not listed here still renders PlannedPage. */
const PAGES = {
  '/': <DashboardPage />,
  '/invoices': <InvoicesPage />,
};

/**
 * Route table (React Router "data router" style: plain objects).
 * Exported separately from main.jsx so tests can render the same routes in memory.
 *
 *   /login, /register, /forgot-password → only for signed-out users (PublicOnlyRoute)
 *   /reset-password        → emailed reset / invite link, open to everyone
 *   everything else        → only for signed-in users (RequireAuth), inside the app shell
 *
 * Route objects without a `path` are "layout routes": they wrap their children without
 * adding to the URL. Every section still renders PlannedPage until its real page is built.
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
                const element = PAGES[item.path] || <PlannedPage item={item} />;
                return item.path === '/' ? { index: true, element } : { path: item.path.slice(1), element };
              }),
              { path: 'invoices/:id', element: <InvoiceReviewPage /> },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
];
