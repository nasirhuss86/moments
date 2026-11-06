import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { ArrowRight, ChevronDown, Infinity as InfinityIcon, LayoutDashboard, Sparkles } from 'lucide-react';
import { useSession } from '../../stores/session';
import { useLibrary } from '../../stores/library';
import { cn, formatBytes } from '../../utils/format';
import { SIDEBAR_NAV } from '../navigation/nav';
import { AccountMenu } from '../navigation/AccountMenu';
import { Logo } from '../ui/Logo';
import { Avatar } from '../ui/Primitives';
import { Button } from '../ui/Button';
import { PrivacySheet } from './PrivacySheet';

export function Sidebar() {
  const account = useSession((s) => s.account);
  const photos = useLibrary((s) => s.photos);
  const files = useLibrary((s) => s.files);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  // There's no fixed quota; the bar shows usage on a log scale up to 1 TB.
  const used = photos.reduce((n, p) => n + p.bytes, 0) + files.reduce((n, f) => n + f.bytes, 0);
  const limit: number | null = null;
  const pct = used ? Math.min(100, Math.max(4, (Math.log10(used) / 12) * 100)) : 0;

  return (
    <aside className="sticky top-0 hidden h-dvh w-[216px] shrink-0 flex-col bg-sidebar px-4 pb-5 pt-8 lg:flex">
      <Logo stacked className="px-3" />

      <nav aria-label="Main" className="mt-8 flex flex-col gap-0.5 [@media(min-height:900px)]:mt-10 [@media(min-height:900px)]:gap-1">
        {SIDEBAR_NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'flex h-10 items-center gap-3.5 rounded-[14px] px-3.5 text-[15px] transition-colors duration-150 [@media(min-height:900px)]:h-11',
                isActive
                  ? 'bg-primary-soft font-semibold text-primary-soft-fg'
                  : 'font-medium text-fg/85 hover:bg-fg/[0.045] hover:text-fg',
              )
            }
          >
            {({ isActive }) => (
              <>
                <Icon size={20} strokeWidth={isActive ? 2.2 : 1.9} className={isActive ? 'text-primary' : 'text-fg/75'} aria-hidden />
                {label}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="mx-3.5 mt-6 h-px bg-line" />

      <section aria-label="Storage" className="mt-5 px-3.5">
        <p className="text-[13px] font-medium text-muted">Storage</p>
        <p className="mt-2 text-[13px] font-medium text-fg">{formatBytes(used)} used</p>
        <div className="mt-2.5 flex items-center gap-2.5">
          <div
            className="h-[5px] flex-1 overflow-hidden rounded-full bg-primary-soft"
            role="progressbar"
            aria-valuenow={Math.round(pct)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Storage used"
          >
            <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${pct}%` }} />
          </div>
          {!limit && <InfinityIcon size={15} className="text-fg/70" aria-label="Unlimited" />}
        </div>
        <p className="mt-2 text-[12.5px] text-muted">Unlimited plan</p>
      </section>

      <div className="mt-auto">
        <div className="relative overflow-hidden rounded-[22px] bg-gradient-to-b [@media(max-height:980px)]:hidden from-primary-soft to-primary-soft/40 px-4 pb-4 pt-5 text-center dark:from-primary-soft dark:to-transparent">
          <Sparkles size={18} className="mx-auto text-[#f5b83d]" fill="#f5c451" strokeWidth={1.5} aria-hidden />
          <p className="mt-2 text-[15px] font-bold leading-snug tracking-[-0.01em] text-fg">
            Your memories.
            <br />
            Forever.
          </p>
          <p className="mt-1 text-[12px] leading-snug text-muted">Encrypted on your device.</p>
          <Button variant="primary" size="sm" iconRight={ArrowRight} className="mt-3.5" onClick={() => setPrivacyOpen(true)}>
            Learn more
          </Button>
        </div>

        <AccountMenu
          align="start"
          trigger={(p) => (
            <button
              type="button"
              {...p}
              className="mt-4 flex w-full items-center gap-3 rounded-[14px] p-1.5 pr-2.5 text-left transition-colors hover:bg-fg/[0.045]"
            >
              <Avatar name={account?.name ?? ''} size={38} />
              <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-fg">{account?.name}</span>
              <ChevronDown size={16} className="text-muted" aria-hidden />
            </button>
          )}
        />
      </div>

      <PrivacySheet open={privacyOpen} onClose={() => setPrivacyOpen(false)} />
    </aside>
  );
}
