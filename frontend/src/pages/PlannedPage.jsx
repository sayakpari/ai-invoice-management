import { Construction } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';

/**
 * Honest placeholder for a section that is not built yet. It shows NO sample numbers or rows —
 * only what the page will do and which real backend endpoints it will use.
 * Props: item — an entry from config/navigation.js
 */
export default function PlannedPage({ item }) {
  return (
    <div className="space-y-6">
      <PageHeader title={item.label} description={item.description} />
      <EmptyState
        icon={Construction}
        title="This screen is not built yet"
        description={(
          <>
            <p>It is planned for an upcoming frontend milestone and will use these backend endpoints:</p>
            <ul className="mt-3 space-y-1 font-mono text-xs text-slate-500">
              {item.endpoints.map((e) => <li key={e}>{e}</li>)}
            </ul>
          </>
        )}
      />
    </div>
  );
}
