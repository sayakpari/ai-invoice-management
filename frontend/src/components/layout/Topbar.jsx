import { useLocation } from 'react-router';
import { Menu } from 'lucide-react';
import { findNavItem } from '../../config/navigation';
import Button from '../ui/Button';
import BackendStatus from './BackendStatus';
import AccountMenu from './AccountMenu';

/**
 * Top bar: menu button (small screens only), current section name, backend status.
 * Props:
 *   onMenuClick (function) — opens the mobile navigation (state lives in AppLayout)
 *   menuOpen    (boolean)  — for aria-expanded, so screen readers know the menu state
 * AccountMenu shows the signed-in user and the Log out button.
 */
export default function Topbar({ onMenuClick, menuOpen }) {
  const { pathname } = useLocation();
  const section = findNavItem(pathname)?.label;

  return (
    <header className="sticky top-0 z-30 flex h-topbar shrink-0 items-center gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6">
      <Button
        variant="ghost"
        size="icon"
        className="-ml-2 lg:hidden"
        onClick={onMenuClick}
        aria-label="Open navigation menu"
        aria-expanded={menuOpen}
        aria-controls="mobile-navigation"
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </Button>
      <p className="truncate text-sm font-medium text-slate-500">{section}</p>
      <div className="ml-auto flex items-center gap-3">
        <BackendStatus />
        <div className="h-6 w-px bg-slate-200" aria-hidden="true" />
        <AccountMenu />
      </div>
    </header>
  );
}
