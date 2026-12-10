import AppLayout from './layouts/AppLayout';
import PlannedPage from './pages/PlannedPage';
import NotFoundPage from './pages/NotFoundPage';
import RouteErrorPage from './pages/RouteErrorPage';
import LoginPage from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';
import { RequireAuth, PublicOnlyRoute } from './auth/RouteGuards';
import { NAV_ITEMS } from './config/navigation';

/**
 * Route table (React Router "data router" style: plain objects).
 * Exported separately from main.jsx so tests can render the same routes in memory.
 *
 *   /login, /register      → only for signed-out users (PublicOnlyRoute)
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
        ],
      },
      {
        element: <RequireAuth />,
        children: [
          {
            path: '/',
            element: <AppLayout />,
            children: [
              ...NAV_ITEMS.map((item) => (item.path === '/'
                ? { index: true, element: <PlannedPage item={item} /> }
                : { path: item.path.slice(1), element: <PlannedPage item={item} /> })),
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
];
