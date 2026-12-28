import { useSyncExternalStore } from 'react';
import Spinner from './ui/Spinner';
import { isServerWaking, subscribeServerWake } from '../api/serverWake';

/** Shown on every screen (sign-in included) while the backend is slow to answer because it was asleep. */
export default function ServerWakeBanner() {
  const waking = useSyncExternalStore(subscribeServerWake, isServerWaking, () => false);
  if (!waking) return null;
  return (
    <div role="status" aria-live="polite" className="fixed inset-x-0 top-0 z-50 flex justify-center p-2">
      <div className="flex max-w-xl items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-md">
        <Spinner className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <p>
          <span className="font-semibold">The server is waking up…</span> It sleeps when nobody uses it, so the first
          request can take up to a minute. Your request will continue by itself.
        </p>
      </div>
    </div>
  );
}
