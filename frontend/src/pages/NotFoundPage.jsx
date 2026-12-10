import { Link } from 'react-router';
import { SearchX } from 'lucide-react';
import EmptyState from '../components/ui/EmptyState';
import { buttonClasses } from '../components/ui/Button';

/** Shown for any URL that matches no route (the "*" route). */
export default function NotFoundPage() {
  return (
    <EmptyState icon={SearchX} title="Page not found" description="The address you opened does not exist in this application.">
      <Link to="/" className={buttonClasses()}>Go to dashboard</Link>
    </EmptyState>
  );
}
