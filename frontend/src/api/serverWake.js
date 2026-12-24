/**
 * "Server is waking up" state.
 *
 * Free hosting (e.g. Render's free plan) puts the backend to sleep when nobody uses it; the first request
 * then takes up to about a minute, and the hosting proxy may answer 502/503/504 meanwhile. The API client
 * (api/client.js) reports slow and proxy-failed requests here; <ServerWakeBanner> shows a message while any
 * request is in that state. Timings live in `wakeConfig` so tests can shorten them.
 */
export const wakeConfig = {
  slowAfterMs: 4000, // a request still running after this long probably woke a sleeping server
  retryWindowMs: 90000, // keep retrying safe (GET) requests for this long after the first attempt
  retryDelaysMs: [2000, 4000, 8000, 10000], // waits between retries; the last one repeats
};

const waking = new Set();
const listeners = new Set();
let snapshot = false;

function emit() {
  const next = waking.size > 0;
  if (next === snapshot) return;
  snapshot = next;
  for (const l of listeners) l();
}

export function markWaking(id) {
  waking.add(id);
  emit();
}
export function clearWaking(id) {
  waking.delete(id);
  emit();
}
export function isServerWaking() {
  return snapshot;
}
export function subscribeServerWake(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
/** Tests only: forget every pending request. */
export function resetServerWake() {
  waking.clear();
  emit();
}

/**
 * True when a failure looks like the hosting layer (not our backend) answering for a sleeping server:
 * no response at all, a timeout, or 502/503/504 WITHOUT our JSON error body. A 503 that carries
 * {"error": …} comes from the backend itself (e.g. "AI service unavailable") and is a real answer.
 */
export function looksLikeSleepingServer(err) {
  if (!err?.response) return err?.code !== 'ERR_CANCELED';
  const { status, data } = err.response;
  return [502, 503, 504].includes(status) && !data?.error;
}
