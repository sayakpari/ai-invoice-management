import { NavLink } from 'react-router';
import { NAV_ITEMS } from '../../config/navigation';

/**
 * The list of navigation links, shared by the desktop sidebar and the mobile menu.
 * NavLink knows whether its route is active: it adds aria-current="page" and lets us style it.
 * Props: onNavigate (optional) — called after a link is clicked (the mobile menu uses it to close).
 */
export default function NavList({ onNavigate }) {
  return (
    <ul className="space-y-1">
      {NAV_ITEMS.map(({ path, label, icon: Icon }) => (
        <li key={path}>
          <NavLink
            to={path}
            end={path === '/'}
            onClick={onNavigate}
            className={({ isActive }) => [
              'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
              isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
            ].join(' ')}
          >
            <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
            {label}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}
