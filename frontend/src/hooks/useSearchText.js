import { useEffect, useRef, useState } from 'react';

const PAUSE_MS = 350;

/**
 * Text of a search box whose value is applied after a short pause (no request per keystroke).
 * The pause can outlive a render, so it always uses the LATEST applied value and callback:
 * otherwise "Clear filters" or another filter chosen meanwhile would be undone.
 *
 *   const [text, setText] = useSearchText(appliedValue, (value) => setFilter('search', value));
 */
export function useSearchText(applied, apply) {
  const [text, setText] = useState(applied);
  const latest = useRef({ applied, apply });
  useEffect(() => { latest.current = { applied, apply }; });
  useEffect(() => setText(applied), [applied]);
  useEffect(() => {
    const t = setTimeout(() => {
      const value = text.trim();
      if (value !== latest.current.applied) latest.current.apply(value);
    }, PAUSE_MS);
    return () => clearTimeout(t);
  }, [text]);
  return [text, setText];
}
