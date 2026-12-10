import Brand from './Brand';
import NavList from './NavList';

/**
 * Desktop sidebar: always visible from the `lg` breakpoint (1024 px), hidden on smaller screens
 * (the MobileNav drawer takes over there). Stateless — it only renders.
 */
export default function Sidebar() {
  return (
    <aside className="fixed inset-y-0 left-0 hidden w-sidebar flex-col border-r border-slate-200 bg-white lg:flex">
      <div className="flex h-topbar shrink-0 items-center border-b border-slate-200 px-5">
        <Brand />
      </div>
      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-3 py-4">
        <NavList />
      </nav>
    </aside>
  );
}
