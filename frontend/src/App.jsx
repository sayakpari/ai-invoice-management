import { RouterProvider } from 'react-router/dom';
import { AuthProvider } from './auth/AuthProvider';

/**
 * AuthProvider sits OUTSIDE the router so the signed-in state survives page changes and every
 * route (including the guards) can read it with useAuth().
 * The router is passed in: the browser uses createBrowserRouter, tests use createMemoryRouter.
 */
export default function App({ router }) {
  return (
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  );
}
