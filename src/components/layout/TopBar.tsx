import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Bell, CloudUpload, Moon, Search, Sun, X } from 'lucide-react';
import { usePreferences } from '../../stores/preferences';
import { useLibrary } from '../../stores/library';
import { useSession } from '../../stores/session';
import { get, post } from '../../services/api';
import { useIsDark } from '../../hooks/useTheme';
import { pickAndUpload } from '../../utils/pick';
import { cn } from '../../utils/format';
import { Button, IconButton } from '../ui/Button';
import { Avatar, Segmented } from '../ui/Primitives';
import { Popover } from '../ui/Menu';
import { AccountMenu } from '../navigation/AccountMenu';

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
    <header className="sticky top-0 z-30 hidden h-[80px] shrink-0 items-center gap-4 bg-transparent px-8 lg:flex lg:rounded-t-[28px]">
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
        <Notifications />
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

interface Note {
  type: 'joined' | 'added' | 'comment';
  albumId: string;
  itemId?: string | null;
  name: string;
  count?: number;
  at: number;
}

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 60 * 24) return `${Math.round(m / 60)}h`;
  return `${Math.round(m / 1440)}d`;
};

/** Activity in shared albums (joins, new photos, comments), polled every minute. */
function Notifications() {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [seenAt, setSeenAt] = useState(0);
  const ref = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const albums = useLibrary((s) => s.albums);
  const title = (id: string) => albums.find((a) => a.id === id)?.title ?? 'a shared album';

  useEffect(() => {
    let alive = true;
    const load = () =>
      get<{ items: Note[]; seenAt: number }>('/notifications')
        .then((r) => {
          if (!alive) return;
          setNotes(r.items);
          setSeenAt(r.seenAt);
        })
        .catch(() => {});
    void load();
    const t = window.setInterval(load, 60_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);

  const unread = notes.some((n) => n.at > seenAt);
  const text = (n: Note) =>
    n.type === 'joined'
      ? `joined “${title(n.albumId)}”`
      : n.type === 'added'
        ? `added ${n.count === 1 ? 'a photo' : `${n.count} photos`} to “${title(n.albumId)}”`
        : `commented in “${title(n.albumId)}”`;

  return (
    <>
      <div className="relative">
        <IconButton
          ref={ref}
          icon={Bell}
          label="Notifications"
          size="lg"
          aria-expanded={open}
          onClick={() => {
            setOpen((o) => !o);
            if (unread) {
              setSeenAt(Date.now());
              void post('/notifications/seen').catch(() => {});
            }
          }}
        />
        {unread && <span className="pointer-events-none absolute right-[9px] top-[9px] size-[9px] rounded-full bg-[#f0445b] ring-2 ring-bg" aria-label="Unread" />}
      </div>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={340} className="p-2">
        <p className="px-3 pb-1 pt-2 text-[13px] font-bold text-fg">Notifications</p>
        {notes.length === 0 ? (
          <p className="px-3 pb-4 pt-2 text-[13.5px] leading-relaxed text-muted">Nothing new. When people join your shared albums, add photos or comment, it shows up here.</p>
        ) : (
          <ul className="max-h-[60vh] overflow-y-auto">
            {notes.map((n, i) => (
              <li key={`${n.type}-${n.albumId}-${n.at}-${i}`}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    navigate(`/albums/${n.albumId}`);
                  }}
                  className={cn('flex w-full gap-3 rounded-[14px] px-3 py-2.5 text-left transition-colors hover:bg-fg/[0.05]')}
                >
                  <Avatar name={n.name} size={32} />
                  <span className="min-w-0 flex-1 text-[13.5px] leading-snug text-fg">
                    <b className="font-semibold">{n.name}</b> {text(n)}
                    <span className="mt-0.5 block text-[12px] text-subtle">{ago(n.at)}</span>
                  </span>
                  {n.at > seenAt && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-label="New" />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Popover>
    </>
  );
}
