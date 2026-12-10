import { Navigate, Outlet, useLocation } from 'react-router';
import { CloudOff } from 'lucide-react';
import { useAuth } from './useAuth';
import { safeRedirectPath } from './redirect';
import FullPageStatus from '../components/ui/FullPageStatus';
import EmptyState from '../components/ui/EmptyState';
import Button from '../components/ui/Button';

/**
 * Wraps every signed-in page.
 *   loading         → "Checking your session…" (no page content yet, no redirect flicker)
 *   unverified      → backend unreachable: explain, offer "Try again" / "Sign out" (never shows the app)
 *   unauthenticated → redirect to /login, remembering where the user was going
 *   authenticated   → render the page (<Outlet />)
 */
export function RequireAuth() {
  const { status, error, retry, logout } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <FullPageStatus message="Checking your session…" />;
  if (status === 'unverified') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-lg">
          <EmptyState
            icon={CloudOff}
            title="We couldn't confirm your session"
            description={`${!error?.status || error.status >= 500 ? 'The server is not responding right now.' : error.message} You stay signed out until the server confirms who you are.`}
          >
            <Button onClick={retry}>Try again</Button>
            <Button variant="secondary" onClick={logout}>Sign out</Button>
          </EmptyState>
        </div>
      </div>
    );
  }
  if (status !== 'authenticated') {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  return <Outlet />;
}

/**
 * Wraps /login and /register. A signed-in user is sent on to where they were going (or "/").
 */
export function PublicOnlyRoute() {
  const { status } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <FullPageStatus message="Checking your session…" />;
  if (status === 'authenticated') {
    return <Navigate to={safeRedirectPath(location.state?.from)} replace />;
  }
  return <Outlet />;
}
