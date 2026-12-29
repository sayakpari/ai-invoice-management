import { useCallback, useState } from 'react';
import { Outlet } from 'react-router';
import Sidebar from '../components/layout/Sidebar';
import Topbar from '../components/layout/Topbar';
import MobileNav from '../components/layout/MobileNav';
import Alert from '../components/ui/Alert';
import { useAuth } from '../auth/useAuth';
import { DEMO_NOTE, isDemoUser } from '../config/demo';

/**
 * The frame around every signed-in page: sidebar + top bar + page content.
 *
 * <Outlet /> is where React Router renders the page that matches the current URL,
 * so the sidebar and top bar stay mounted while only the content area changes.
 *
 * State: `mobileNavOpen` lives here because two siblings need it — the Topbar opens the
 * menu and MobileNav shows/closes it ("lifting state up" to the closest common parent).
 */
export default function AppLayout() {
  const { user } = useAuth();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);

  return (
    <div className="min-h-screen">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:shadow"
      >
        Skip to content
      </a>
      <Sidebar />
      <MobileNav open={mobileNavOpen} onClose={closeMobileNav} />
      <div className="flex min-h-screen flex-col lg:pl-sidebar">
        <Topbar onMenuClick={() => setMobileNavOpen(true)} menuOpen={mobileNavOpen} />
        {/* tabIndex -1: lets the "Skip to content" link move keyboard focus here (not a Tab stop itself). */}
        <main id="main-content" tabIndex={-1} className="flex-1 px-4 py-6 focus:outline-none sm:px-6 lg:px-8">
          <div className="mx-auto max-w-7xl">
            {isDemoUser(user) && <div className="mb-6"><Alert type="info">{DEMO_NOTE}</Alert></div>}
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
