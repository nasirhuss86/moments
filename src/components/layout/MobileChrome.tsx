import { useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Plus, Search } from '../ui/icons';
import { useSession } from '../../stores/session';
import { useUi } from '../../stores/ui';
import { cn } from '../../utils/format';
import { TAB_NAV, type NavEntry } from '../navigation/nav';
import { AccountMenu } from '../navigation/AccountMenu';
import { NotificationBell } from './Notifications';
import { Logo } from '../ui/Logo';
import { Avatar } from '../ui/Primitives';

export function MobileHeader({ transparent }: { transparent?: boolean }) {
  const account = useSession((s) => s.account);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  const solid = !transparent || scrolled;

  return (
    <header
      className={cn(
        'pt-safe sticky top-0 z-30 transition-[background-color,box-shadow] duration-200 lg:hidden',
        solid ? 'bg-bg/80 shadow-[0_0.5px_0_var(--border)] backdrop-blur-xl backdrop-saturate-150' : 'bg-transparent',
      )}
    >
      <div className="flex h-14 items-center gap-2 px-4">
        <Link to="/" aria-label="Moments landing page">
          <Logo />
        </Link>
        <div className="ml-auto flex items-center gap-1">
          <Link to="/search" aria-label="Search" className="ghost size-10 text-fg">
            <Search size={21} strokeWidth={2.1} />
          </Link>
          <NotificationBell size="md" />
          <AccountMenu
            trigger={(p) => (
              <button type="button" {...p} aria-label="Account" className="rounded-full p-1 active:scale-95">
                <Avatar name={account?.name ?? ''} size={32} />
              </button>
            )}
          />
        </div>
      </div>
    </header>
  );
}

function Tab({ to, label, icon: Icon, end }: NavEntry) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          'flex h-[54px] flex-col items-center justify-center gap-[3px] text-[10.5px] font-semibold transition-colors',
          isActive ? 'text-primary' : 'text-fg/55 active:text-fg',
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon size={23} strokeWidth={isActive ? 2.25 : 1.9} aria-hidden />
          {label}
        </>
      )}
    </NavLink>
  );
}

export function BottomNav() {
  const setAddSheetOpen = useUi((s) => s.setAddSheetOpen);
  return (
    <nav
      aria-label="Main"
      className="glass-surface fixed inset-x-0 bottom-0 z-40 rounded-t-[24px] !bg-[color-mix(in_srgb,var(--surface)_88%,transparent)] pb-[env(safe-area-inset-bottom)] lg:hidden"
      style={{ boxShadow: '0 -0.5px 0 var(--border), 0 -8px 30px -12px rgb(30 26 80 / 0.12)' }}
    >
      <div className="mx-auto grid max-w-lg grid-cols-5 items-center px-2">
        {TAB_NAV.left.map((t) => (
          <Tab key={t.to} {...t} />
        ))}
        <div className="flex justify-center">
          <button
            type="button"
            aria-label="Add photos, videos or files"
            onClick={() => setAddSheetOpen(true)}
            className="glass glass-primary size-[46px]"
          >
            <Plus size={24} strokeWidth={2.6} aria-hidden />
          </button>
        </div>
        {TAB_NAV.right.map((t) => (
          <Tab key={t.to} {...t} />
        ))}
      </div>
    </nav>
  );
}
