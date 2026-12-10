import { useRouteError } from 'react-router';
import { AlertTriangle } from 'lucide-react';
import EmptyState from '../components/ui/EmptyState';
import Button from '../components/ui/Button';

/**
 * Error boundary for the router: if a page crashes while rendering, this is shown instead of a
 * blank white screen. Technical details are logged to the browser console, not shown to users.
 */
export default function RouteErrorPage() {
  const error = useRouteError();
  // eslint-disable-next-line no-console
  console.error(error);
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-lg">
        <EmptyState
          icon={AlertTriangle}
          title="Something went wrong"
          description="An unexpected error occurred while showing this page. Reloading usually fixes it."
        >
          <Button onClick={() => window.location.reload()}>Reload page</Button>
        </EmptyState>
      </div>
    </div>
  );
}
