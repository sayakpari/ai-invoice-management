import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import Brand from './Brand';
import NavList from './NavList';
import Button from '../ui/Button';

/**
 * Slide-over navigation for phones and tablets (below `lg`).
 * It is only rendered while open, so its links are never focusable when it is hidden.
 *
 * Props:
 *   open    (boolean)  — controlled by AppLayout (the parent owns the state)
 *   onClose (function) — asks the parent to close it
 *
 * Closes on: the X button, a click on the dimmed background, the Escape key, or choosing a link.
 */
export default function MobileNav({ open, onClose }) {
  const closeButtonRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    closeButtonRef.current?.focus(); // move keyboard focus into the menu
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} aria-hidden="true" data-testid="mobile-nav-backdrop" />
      <div id="mobile-navigation" className="relative flex h-full w-72 max-w-[85%] flex-col bg-white shadow-xl">
        <div className="flex h-topbar shrink-0 items-center justify-between border-b border-slate-200 px-4">
          <Brand />
          <Button ref={closeButtonRef} variant="ghost" size="icon" onClick={onClose} aria-label="Close navigation menu">
            <X className="h-5 w-5" aria-hidden="true" />
          </Button>
        </div>
        <nav aria-label="Mobile navigation" className="flex-1 overflow-y-auto px-3 py-4">
          <NavList onNavigate={onClose} />
        </nav>
      </div>
    </div>
  );
}
