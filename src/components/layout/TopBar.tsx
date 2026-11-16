import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { CloudUpload, Moon, Search, Sun, X } from '../ui/icons';
import { usePreferences } from '../../stores/preferences';
import { useSession } from '../../stores/session';
import { useIsDark } from '../../hooks/useTheme';
import { pickAndUpload } from '../../utils/pick';
import { Button } from '../ui/Button';
import { Avatar, Segmented } from '../ui/Primitives';
import { AccountMenu } from '../navigation/AccountMenu';
import { NotificationBell } from './Notifications';

export function TopBar() {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const onSearch = location.pathname === '/search';
  const [q, setQ] = useState(onSearch ? (params.get('q') ?? '') : '');
  const inputRef = useRef<HTMLInputElement>(null);
  const account = useSession((s) => s.account);
  const setTheme = usePreferences((s) => s.setTheme);
  const dark = useIsDark();

  useEffect(() => {
    if (!onSearch) setQ('');
  }, [onSearch]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && !/INPUT|TEXTAREA/.test(t.tagName) && !document.querySelector('[role="dialog"]')) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const update = (value: string) => {
    setQ(value);
    navigate(value ? `/search?q=${encodeURIComponent(value)}` : '/search', { replace: onSearch });
  };

  return (
    <header className="relative z-30 hidden h-[80px] shrink-0 items-center gap-4 bg-sidebar px-8 lg:flex">
      <form
        role="search"
        className="search-field flex h-12 w-full max-w-[540px] items-center gap-3 rounded-full pl-[18px] pr-2"
        onSubmit={(e) => {
          e.preventDefault();
          update(q);
        }}
      >
        <Search size={19} strokeWidth={2.1} className="shrink-0 text-fg/70" aria-hidden />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => update(e.target.value)}
          placeholder="Search your photos..."
          aria-label="Search your photos"
          className="h-full min-w-0 flex-1 bg-transparent text-[15px] font-medium text-fg outline-none placeholder:font-medium placeholder:text-muted"
        />
        {q ? (
          <button type="button" onClick={() => update('')} aria-label="Clear search" className="ghost size-8 text-muted">
            <X size={16} />
          </button>
        ) : (
          <kbd className="mr-1.5 rounded-md border border-line bg-surface px-1.5 py-0.5 font-sans text-[11px] font-semibold text-subtle">/</kbd>
        )}
      </form>

      <div className="ml-auto flex items-center gap-3">
        <Button variant="primary" icon={CloudUpload} className="h-11 px-5 text-[15px]" onClick={() => pickAndUpload()}>
          Upload
        </Button>
        <Segmented
          label="Theme"
          iconOnly
          value={dark ? 'dark' : 'light'}
          onChange={(v) => setTheme(v)}
          options={[
            { value: 'light', label: 'Light mode', icon: Sun },
            { value: 'dark', label: 'Dark mode', icon: Moon },
          ]}
        />
        <NotificationBell />
        <AccountMenu
          trigger={(p) => (
            <button type="button" {...p} aria-label="Account" className="rounded-full transition-transform active:scale-95">
              <Avatar name={account?.name ?? ''} size={42} className="ring-[3px] ring-surface shadow-[0_2px_8px_rgb(30_26_80/0.12)]" />
            </button>
          )}
        />
      </div>
    </header>
  );
}
