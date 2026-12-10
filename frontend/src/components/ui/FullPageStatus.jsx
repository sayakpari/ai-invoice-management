import Spinner from './Spinner';

/** Centred spinner + message for whole-screen waits (e.g. checking a saved session). */
export default function FullPageStatus({ message }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div role="status" className="flex items-center gap-3 text-sm text-slate-600">
        <Spinner className="h-5 w-5 text-brand-600" />
        {message}
      </div>
    </div>
  );
}
