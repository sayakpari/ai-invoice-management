import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { toApiError } from '../api/client';

/**
 * Load data from the API and keep loading / error / data state for a page.
 *
 *   const { data, error, loading, reload } = useApiData((signal) => listInvoices(params, { signal }), [key]);
 *
 * - Re-runs when `deps` change; an older request still in flight is cancelled (no stale results).
 * - `reload({ quiet: true })` refreshes without showing the loading state (used for polling).
 * - `error` is the normalised API error ({ status, code, message }).
 */
export function useApiData(fetcher, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const controllerRef = useRef(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const run = useCallback(async ({ quiet = false } = {}) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    if (!quiet) setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await fetcherRef.current(controller.signal);
      if (!controller.signal.aborted) setState({ data, error: null, loading: false });
    } catch (err) {
      if (controller.signal.aborted || axios.isCancel(err)) return;
      setState((s) => ({ data: quiet ? s.data : null, error: toApiError(err), loading: false }));
    }
  }, []);

  useEffect(() => {
    run();
    return () => controllerRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const setData = useCallback((updater) => setState((s) => ({ ...s, data: typeof updater === 'function' ? updater(s.data) : updater })), []);
  return { ...state, reload: run, setData };
}
