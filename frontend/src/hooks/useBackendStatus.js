import { useCallback, useEffect, useRef, useState } from 'react';
import { getBackendHealth } from '../api/system';

const POLL_MS = 60000;

/**
 * Tracks whether the backend is reachable, using the real GET /health endpoint.
 *
 * Returns { status, checkedAt, recheck }
 *   status: 'checking' | 'online' | 'degraded' (API up, database down) | 'offline' (no response)
 *
 * React concepts: useState (remember the result), useEffect (start/stop polling when the
 * component mounts/unmounts), useRef (keep the AbortController without causing re-renders),
 * useCallback (stable `recheck` function).
 */
export function useBackendStatus() {
  const [state, setState] = useState({ status: 'checking', checkedAt: null });
  const controllerRef = useRef(null);

  const recheck = useCallback(async () => {
    controllerRef.current?.abort(); // cancel an older request still in flight
    const controller = new AbortController();
    controllerRef.current = controller;
    setState((s) => ({ ...s, status: 'checking' }));
    try {
      const body = await getBackendHealth({ signal: controller.signal });
      if (controller.signal.aborted) return;
      setState({ status: body?.status === 'ok' ? 'online' : 'degraded', checkedAt: new Date() });
    } catch {
      if (controller.signal.aborted) return;
      setState({ status: 'offline', checkedAt: new Date() });
    }
  }, []);

  useEffect(() => {
    recheck();
    const id = setInterval(recheck, POLL_MS);
    return () => {
      clearInterval(id);
      controllerRef.current?.abort();
    };
  }, [recheck]);

  return { ...state, recheck };
}
