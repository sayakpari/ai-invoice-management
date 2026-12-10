import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import Brand from './Brand';
import NavList from './NavList';
import Button from '../ui/Button';

const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Slide-over navigation for phones and tablets (below `lg`).
 * It is only rendered while open, so its links are never focusable when it is hidden.
 *
 * Props:
 *   open    (boolean)  — controlled by AppLayout (the parent owns the state)
 *   onClose (function) — asks the parent to close it
 *
 * Closes on: the X button, a click on the dimmed background, the Escape key, or choosing a link.
 *
 * Accessibility (behaves like a modal dialog, because it is announced as one):
 *   - focus moves to the close button when it opens;
 *   - Tab / Shift+Tab cycle inside the menu (focus cannot wander to the hidden page behind it);
 *   - when it closes, focus returns to the element that opened it (the menu button);
 *   - the page behind does not scroll while it is open.
 */
export default function MobileNav({ open, onClose }) {
  const panelRef = useRef(null);
  const closeButtonRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement; // remember who opened the menu
    closeButtonRef.current?.focus();

    const onKey = (e) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const items = [...panelRef.current.querySelectorAll(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Cleanup runs when the menu closes (or the component unmounts).
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} aria-hidden="true" data-testid="mobile-nav-backdrop" />
      <div ref={panelRef} id="mobile-navigation" className="relative flex h-full w-72 max-w-[85%] flex-col bg-white shadow-xl">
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
