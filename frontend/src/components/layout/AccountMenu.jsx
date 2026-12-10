import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { useAuth } from '../../auth/useAuth';
import Button from '../ui/Button';
import Spinner from '../ui/Spinner';

const ROLE_LABELS = { owner: 'Owner', accountant: 'Accountant', admin: 'Platform admin' };

function initials(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts.at(-1)[0] : '')).toUpperCase() || '?';
}

/**
 * Signed-in user's name, business and role (from GET /api/auth/me or the login response),
 * and the Log out button. On small screens only the initials and the button icon are shown.
 */
export default function AccountMenu() {
  const { user, business, logout } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  if (!user) return null;

  const subtitle = [business?.name, ROLE_LABELS[user.role] || user.role].filter(Boolean).join(' · ');

  async function onLogout() {
    setSigningOut(true);
    await logout(); // the route guard then redirects to /login
  }

  return (
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-2.5" title={user.email}>
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700" aria-hidden="true">
          {initials(user.name)}
        </div>
        <div className="hidden min-w-0 leading-tight md:block">
          <p className="truncate text-sm font-medium text-slate-900" data-testid="account-name">{user.name}</p>
          <p className="truncate text-xs text-slate-500">{subtitle}</p>
        </div>
        <span className="sr-only md:hidden">{`Signed in as ${user.name}`}</span>
      </div>
      <Button variant="ghost" size="sm" onClick={onLogout} disabled={signingOut} aria-label="Log out">
        {signingOut ? <Spinner /> : <LogOut className="h-4 w-4" aria-hidden="true" />}
        <span className="hidden sm:inline">{signingOut ? 'Signing out…' : 'Log out'}</span>
      </Button>
    </div>
  );
}
