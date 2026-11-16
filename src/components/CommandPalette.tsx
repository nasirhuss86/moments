import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { BookImage, CloudUpload, KeyRound, Lock, Moon, Plus, Search, Settings, Sun, Workflow, type AppIcon } from './ui/icons';
import { SIDEBAR_NAV } from './navigation/nav';
import { Sheet } from './ui/Sheet';
import { useLibrary } from '../stores/library';
import { usePreferences } from '../stores/preferences';
import { useUi } from '../stores/ui';
import { useSecureVault } from '../services/secureVault';
import { loadSecretRecords } from '../services/secretRepository';
import { openSecretEnvelope } from '../services/secrets';
import { useIsDark } from '../hooks/useTheme';
import { usePhotoActions } from '../hooks/usePhotoActions';
import { pickAndUpload } from '../utils/pick';
import { cn } from '../utils/format';
import { useCommandPalette } from '../stores/commandPalette';

interface Command {
  id: string;
  group: 'Search' | 'Actions' | 'Go to' | 'Albums' | 'Vault';
  label: string;
  hint?: string;
  icon: AppIcon;
  keywords?: string;
  run: () => void;
}

// --- Secure Vault titles ---------------------------------------------------------------------
// Only names and types are kept, only while the vault is unlocked, and only in memory. Secret
// values are decrypted to read the name and immediately dropped; they never reach the palette.
let vaultTitles: { key: CryptoKey; items: { id: string; name: string; type: string }[] } | null = null;
let vaultLoading: Promise<void> | null = null;
useSecureVault.subscribe((s) => { if (!s.key) vaultTitles = null; });

function useVaultTitles(open: boolean) {
  const key = useSecureVault((s) => s.key);
  const [, force] = useState(0);
  useEffect(() => {
    // Refresh on every open (entries change); the previous list shows meanwhile.
    if (!open || !key || vaultLoading) return;
    vaultLoading = (async () => {
      const rows = await loadSecretRecords();
      const items = (await Promise.all(rows.map(async (row) => {
        try {
          const entry = await openSecretEnvelope(row, key);
          return { id: row.id, name: entry.name, type: entry.type as string };
        } catch {
          return null;
        }
      }))).filter((x): x is { id: string; name: string; type: string } => Boolean(x));
      if (useSecureVault.getState().key === key) vaultTitles = { key, items };
    })().catch(() => {}).finally(() => { vaultLoading = null; force((n) => n + 1); });
  }, [open, key]);
  return key && vaultTitles?.key === key ? vaultTitles.items : [];
}

// --- Matching --------------------------------------------------------------------------------
function score(text: string, query: string) {
  const t = text.toLowerCase();
  if (t.startsWith(query)) return 3;
  if (t.split(/[\s/·-]+/).some((w) => w.startsWith(query))) return 2;
  if (t.includes(query)) return 1;
  return 0;
}

const SECRET_LABELS: Record<string, string> = { login: 'Login', api_key: 'API key', ssh_key: 'SSH key', secure_note: 'Note', payment_card: 'Card', identity: 'Identity', wifi: 'Wi-Fi', recovery_codes: 'Recovery codes' };

/** Ctrl/Cmd+K: jump anywhere, run actions, open albums or (while unlocked) Secure Vault entries by name. */
export function CommandPalette() {
  const { open, setOpen, setHelp } = useCommandPalette();
  const navigate = useNavigate();
  const albums = useLibrary((s) => s.albums);
  const vaultUnlocked = useSecureVault((s) => s.unlocked);
  const setTheme = usePreferences((s) => s.setTheme);
  const dark = useIsDark();
  const vault = useVaultTitles(open);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const baseId = useId();

  const close = () => setOpen(false);
  const go = (to: string) => () => navigate(to);

  const commands = useMemo<Command[]>(() => {
    const actions: Command[] = [
      { id: 'upload', group: 'Actions', label: 'Upload photos and videos', hint: 'U', icon: CloudUpload, keywords: 'add import', run: () => pickAndUpload() },
      { id: 'new-album', group: 'Actions', label: 'New album', icon: Plus, keywords: 'create album', run: go('/albums?new=1') },
      { id: 'new-automation', group: 'Actions', label: 'New automation', icon: Workflow, keywords: 'create download pipeline', run: go('/automations?new=1') },
      { id: 'add-password', group: 'Actions', label: 'Add password', icon: KeyRound, keywords: 'new login secret vault entry', run: go('/vault?new=password') },
      ...(vaultUnlocked ? [{ id: 'lock-vault', group: 'Actions' as const, label: 'Lock Secure Vault', hint: 'Ctrl L', icon: Lock, keywords: 'vault lock', run: () => { useSecureVault.getState().lock(); useUi.getState().toast('Secure Vault locked'); } }] : []),
      { id: 'theme', group: 'Actions', label: dark ? 'Switch to light mode' : 'Switch to dark mode', icon: dark ? Sun : Moon, keywords: 'theme toggle dark light appearance', run: () => setTheme(dark ? 'light' : 'dark') },
      { id: 'shortcuts', group: 'Actions', label: 'Keyboard shortcuts', hint: '?', icon: Settings, keywords: 'help keys', run: () => setHelp(true) },
    ];
    const nav: Command[] = [
      ...SIDEBAR_NAV.map((n) => ({ id: `nav-${n.to}`, group: 'Go to' as const, label: n.label, icon: n.icon, run: go(n.to) })),
      { id: 'nav-search', group: 'Go to', label: 'Search', hint: '/', icon: Search, run: go('/search') },
      { id: 'nav-settings', group: 'Go to', label: 'Settings', icon: Settings, keywords: 'preferences account notifications developer', run: go('/settings') },
    ];
    const albumItems: Command[] = albums.map((a) => ({ id: `album-${a.id}`, group: 'Albums', label: a.title || 'Untitled album', icon: BookImage, run: go(`/albums/${a.id}`) }));
    const vaultItems: Command[] = vault.map((v) => ({ id: `vault-${v.id}`, group: 'Vault', label: v.name || 'Untitled entry', hint: SECRET_LABELS[v.type], icon: KeyRound, run: go(`/vault?entry=${encodeURIComponent(v.id)}`) }));
    return [...actions, ...nav, ...albumItems, ...vaultItems];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [albums, vault, vaultUnlocked, dark]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands.filter((c) => c.group === 'Actions' || c.group === 'Go to');
    const matched = commands
      .map((c) => ({ c, s: Math.max(score(c.label, q), c.keywords ? score(c.keywords, q) - 1 : 0) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.c);
    // Cap each group so a big album list can't push everything else out.
    const perGroup = new Map<string, number>();
    const capped = matched.filter((c) => { const n = (perGroup.get(c.group) ?? 0) + 1; perGroup.set(c.group, n); return n <= 8; });
    const search: Command = { id: 'search', group: 'Search', label: `Search photos for “${query.trim()}”`, icon: Search, run: () => navigate(`/search?q=${encodeURIComponent(query.trim())}`) };
    return [search, ...capped];
  }, [commands, query, navigate]);

  // Results are grouped visually in this order; keyboard order follows the same order.
  const ordered = useMemo(() => {
    const order = ['Search', 'Actions', 'Go to', 'Albums', 'Vault'];
    return [...results].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
  }, [results]);

  useEffect(() => {
    if (!open) return;
    restoreFocus.current = document.activeElement as HTMLElement | null;
    setQuery('');
    setActive(0);
    requestAnimationFrame(() => input.current?.focus());
    return () => restoreFocus.current?.focus?.();
  }, [open]);

  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  const run = (c: Command | undefined) => {
    if (!c) return;
    close();
    // Let the palette unmount (and focus return) before the action opens its own UI.
    requestAnimationFrame(() => c.run());
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % Math.max(1, ordered.length)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i - 1 + ordered.length) % Math.max(1, ordered.length)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(Math.max(0, ordered.length - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(ordered[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    // Focus trap: the input is the only focusable thing; options are chosen with the arrows.
    else if (e.key === 'Tab') e.preventDefault();
  };

  const optionId = (i: number) => `${baseId}-opt-${i}`;
  let lastGroup = '';

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-start justify-center bg-black/40 px-4 pt-[12vh] backdrop-blur-[2px]" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-modal="true" aria-label="Command palette" className="sheet-surface anim-pop-in w-full max-w-[560px] overflow-hidden rounded-[22px] shadow-2xl" onKeyDown={onKeyDown}>
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search size={18} className="shrink-0 text-muted" aria-hidden />
          <input
            ref={input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search actions, pages, albums…"
            aria-label="Command palette search"
            role="combobox"
            aria-expanded="true"
            aria-controls={`${baseId}-list`}
            aria-activedescendant={ordered[active] ? optionId(active) : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            className="h-14 min-w-0 flex-1 bg-transparent text-[15.5px] text-fg outline-none placeholder:text-muted"
          />
          <kbd className="rounded-md border border-line px-1.5 py-0.5 font-sans text-[11px] font-semibold text-subtle">Esc</kbd>
        </div>
        <ul ref={list} id={`${baseId}-list`} role="listbox" aria-label="Results" className="max-h-[52vh] overflow-y-auto p-2">
          {ordered.length === 0 && <li className="px-3 py-6 text-center text-[13.5px] text-muted">No matches</li>}
          {ordered.map((c, i) => {
            const header = c.group !== lastGroup && c.group !== 'Search' ? c.group : null;
            lastGroup = c.group;
            const Icon = c.icon;
            return (
              <li key={c.id} role="presentation">
                {header && <p className="px-3 pb-1 pt-2.5 text-[11.5px] font-semibold uppercase tracking-wide text-subtle" aria-hidden>{header}</p>}
                <div
                  id={optionId(i)}
                  data-index={i}
                  role="option"
                  aria-selected={i === active}
                  onMouseMove={() => setActive(i)}
                  onClick={() => run(c)}
                  className={cn('flex cursor-pointer items-center gap-3 rounded-[12px] px-3 py-2.5 text-[14px] text-fg', i === active && 'bg-fg/[0.07]')}
                >
                  <Icon size={17} className="shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{c.label}</span>
                  {c.hint && <span className="shrink-0 text-[11.5px] font-medium text-subtle">{c.hint}</span>}
                </div>
              </li>
            );
          })}
        </ul>
        {!vaultUnlocked && query.trim() && <p className="border-t border-line px-4 py-2 text-[12px] text-muted">Unlock the Secure Vault to find its entries here.</p>}
      </div>
    </div>,
    document.body,
  );
}

// --- Global shortcuts --------------------------------------------------------------------------

const SHORTCUTS: [string, string][] = [
  ['Ctrl/⌘ K', 'Command palette'],
  ['?', 'Show this list'],
  ['/', 'Search'],
  ['U', 'Upload'],
  ['G then P', 'Go to Photos'],
  ['G then A', 'Go to Albums'],
  ['G then V', 'Go to Vault'],
  ['G then T', 'Go to Trash'],
  ['F', 'Favourite the selected items'],
  ['Delete', 'Move the selected items to Trash'],
  ['Esc', 'Close or clear the selection'],
  ['← / →', 'Previous / next item in the viewer'],
  ['Ctrl/⌘ L', 'Lock the Secure Vault'],
];

const isEditing = (el: EventTarget | null) => {
  const t = el as HTMLElement | null;
  return Boolean(t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)));
};

/** Global keyboard shortcuts plus the "?" help sheet. Single keys never fire while typing or with a dialog open. */
export function KeyboardShortcuts() {
  const navigate = useNavigate();
  const { help, setHelp, setOpen } = useCommandPalette();
  const actions = usePhotoActions();

  useEffect(() => {
    let pendingG = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!useCommandPalette.getState().open);
        return;
      }
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isEditing(e.target)) return;
      if (useCommandPalette.getState().open || document.querySelector('[role="dialog"]')) return;

      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (pendingG && Date.now() - pendingG < 1500) {
        pendingG = 0;
        const to = { p: '/dashboard', a: '/albums', v: '/vault', t: '/trash' }[key];
        if (to) { e.preventDefault(); navigate(to); }
        return;
      }
      pendingG = 0;

      const selection = [...useUi.getState().selection];
      if (key === '?') { e.preventDefault(); setHelp(true); }
      else if (key === 'g') pendingG = Date.now();
      else if (key === 'u') { e.preventDefault(); pickAndUpload(); }
      else if (key === '/') {
        // The desktop top bar focuses its own search field; elsewhere (phones) open the Search page.
        const field = document.querySelector<HTMLInputElement>('input[aria-label="Search your photos"]');
        if (!field || !field.offsetParent) { e.preventDefault(); navigate('/search'); }
      } else if (key === 'f' && selection.length) {
        e.preventDefault();
        const photos = useLibrary.getState().photos.filter((p) => selection.includes(p.id));
        void actions.favorite(selection, !photos.every((p) => p.isFavorite));
      } else if (key === 'Delete' && selection.length) {
        e.preventDefault();
        void actions.trash(selection);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, setHelp, setOpen, actions]);

  return (
    <Sheet open={help} onClose={() => setHelp(false)} size="sm" title="Keyboard shortcuts" description="Single-key shortcuts are ignored while you’re typing.">
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2.5 text-[13.5px]">
        {SHORTCUTS.map(([k, label]) => (
          <div key={k} className="contents">
            <dt><kbd className="whitespace-nowrap rounded-md border border-line bg-surface px-1.5 py-0.5 font-sans text-[12px] font-semibold text-fg">{k}</kbd></dt>
            <dd className="text-muted">{label}</dd>
          </div>
        ))}
      </dl>
    </Sheet>
  );
}
