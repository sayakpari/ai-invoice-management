import AppLayout from './layouts/AppLayout';
import PlannedPage from './pages/PlannedPage';
import NotFoundPage from './pages/NotFoundPage';
import RouteErrorPage from './pages/RouteErrorPage';
import { NAV_ITEMS } from './config/navigation';

/**
 * Route table (React Router "data router" style: plain objects).
 * Exported separately from main.jsx so tests can render the same routes in memory.
 *
 * Every navigation entry currently renders PlannedPage; each one will be replaced by its real
 * page in later milestones. Login/registration routes are added outside AppLayout next.
 */
export const routes = [
  {
    path: '/',
    element: <AppLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      ...NAV_ITEMS.map((item) => (item.path === '/'
        ? { index: true, element: <PlannedPage item={item} /> }
        : { path: item.path.slice(1), element: <PlannedPage item={item} /> })),
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
