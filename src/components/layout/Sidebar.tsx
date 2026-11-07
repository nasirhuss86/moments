import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { ArrowRight, ChevronDown, HardDrive, Infinity as InfinityIcon, LockKeyhole, Sparkles } from 'lucide-react';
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
  const used = photos.reduce((n, p) => n + p.bytes, 0) + files.reduce((n, f) => n + f.bytes, 0);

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

      <section aria-label="Storage" className="mt-6 px-2">
        <div className="glass-surface relative isolate overflow-hidden rounded-[20px] p-3.5">
          <div aria-hidden className="pointer-events-none absolute -right-8 -top-9 size-24 rounded-full bg-primary/15 blur-2xl" />
          <div className="relative">
            <div className="flex items-center gap-2.5">
              <span className="glass glass-active size-8 !shrink-0 !gap-0 !rounded-[12px]">
                <HardDrive size={16} strokeWidth={2} aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-[12.5px] font-semibold leading-tight text-fg">Storage</p>
                <p className="mt-1 flex items-center gap-1 text-[10px] leading-none text-muted">
                  <LockKeyhole size={10} strokeWidth={2} aria-hidden />
                  <span>Encrypted library</span>
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-baseline gap-1.5">
              <p className="text-[20px] font-bold leading-none tracking-[-0.045em] tabular-nums text-fg">{formatBytes(used)}</p>
              <span className="text-[10.5px] font-medium text-muted">used</span>
            </div>

            <div className="mt-3.5 flex items-center justify-between rounded-[12px] bg-fg/[0.035] px-2.5 py-2 dark:bg-white/[0.045]">
              <span className="text-[10px] font-medium text-muted">Your plan</span>
              <span className="flex items-center gap-1 text-[10.5px] font-semibold text-primary-soft-fg">
                <InfinityIcon size={13} strokeWidth={2.2} aria-hidden />
                <span>Unlimited</span>
              </span>
            </div>
          </div>
        </div>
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
