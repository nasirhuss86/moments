import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, ImagePlus, Loader2, Users, X } from '../ui/icons';
import { acceptUploads, createDropLink, listDropLinks, listPendingUploads, pendingThumbUrl, rejectUploads, revokeDropLink, type DropLink, type PendingUpload } from '../../services/drops';
import { useLibrary } from '../../stores/library';
import { useUi } from '../../stores/ui';
import type { Album } from '../../types';
import { cn, formatBytes, formatDate, pluralize } from '../../utils/format';
import { Sheet } from '../ui/Sheet';
import { Button } from '../ui/Button';
import { Segmented, SelectCheck } from '../ui/Primitives';
import { Field } from '../ui/Dialogs';
import { LinkResult } from '../sharing/LinkResult';

const GB = 1024 ** 3;

/** "Collect photos": create guest upload links for an album and manage existing ones. */
export function CollectPhotosSheet({ album, open, onClose, onChanged }: { album: Album; open: boolean; onClose: () => void; onChanged: () => void }) {
  const [expiry, setExpiry] = useState<'1' | '7' | '30'>('7');
  const [maxFiles, setMaxFiles] = useState(200);
  const [maxGb, setMaxGb] = useState(5);
  const [password, setPassword] = useState('');
  const [requireName, setRequireName] = useState(false);
  const [autoAccept, setAutoAccept] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [links, setLinks] = useState<DropLink[]>([]);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const toast = useUi((s) => s.toast);

  const refresh = useCallback(() => listDropLinks(album.id).then(setLinks).catch(() => setLinks([])), [album.id]);
  useEffect(() => {
    if (!open) return;
    setUrl(null);
    setPassword('');
    void refresh();
  }, [open, refresh]);

  const create = async () => {
    setBusy(true);
    try {
      const link = await createDropLink({
        albumId: album.id, albumTitle: album.title, expiresInDays: Number(expiry) as 1 | 7 | 30,
        maxFiles: Math.max(1, Math.min(1000, Math.round(maxFiles) || 200)), maxBytes: Math.round(Math.max(0.01, Math.min(20, maxGb || 5)) * GB),
        password: password || null, requireName, autoAccept,
      });
      setUrl(link);
      void refresh();
      onChanged();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const copy = async (link: DropLink) => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(link.id);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      /* clipboard blocked */
    }
  };

  const active = links.filter((l) => l.state === 'ok');

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="sm"
      title={url ? 'Upload link ready' : 'Collect photos'}
      description={url ? 'Anyone with this link can add photos and videos. They can’t see the album or each other’s uploads.' : `Let people without an account add photos to “${album.title}”. You review everything before it appears.`}
      footer={
        url ? (
          <Button variant="primary" size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={onClose}>Cancel</Button>
            <Button variant="primary" size="lg" icon={busy ? Loader2 : ImagePlus} disabled={busy} className={cn('w-full sm:h-10 sm:w-auto sm:text-sm', busy && '[&_svg]:animate-spin')} onClick={() => void create()}>
              Create upload link
            </Button>
          </>
        )
      }
    >
      {url ? (
        <LinkResult url={url} title={`Add photos to “${album.title}”`} note="The key is in the part after #. Moments never sees it, so share the whole link." />
      ) : (
        <div className="flex flex-col gap-5">
          <Field label="Link works for">
            <Segmented label="Expiry" value={expiry} onChange={setExpiry} options={[{ value: '1', label: '1 day' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }]} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Max files">
              <input type="number" min={1} max={1000} value={maxFiles} onChange={(e) => setMaxFiles(Number(e.target.value))} className="input" />
            </Field>
            <Field label="Max total (GB)">
              <input type="number" min={0.01} max={20} step={0.5} value={maxGb} onChange={(e) => setMaxGb(Number(e.target.value))} className="input" />
            </Field>
          </div>
          <Field label="Password (optional)">
            <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Leave empty for no password" className="input" />
          </Field>
          <label className="flex items-center gap-3 text-[14px] text-fg">
            <input type="checkbox" checked={requireName} onChange={(e) => setRequireName(e.target.checked)} className="size-4 accent-[var(--primary)]" />
            Ask guests for their name
          </label>
          <label className="flex items-start gap-3 text-[14px] text-fg">
            <input type="checkbox" checked={autoAccept} onChange={(e) => setAutoAccept(e.target.checked)} className="mt-0.5 size-4 accent-[var(--primary)]" />
            <span>Accept uploads automatically<span className="block text-[12.5px] text-muted">They’re added the next time you open this album. The server can’t add them on its own.</span></span>
          </label>
          {active.length > 0 && (
            <section>
              <h3 className="mb-2 text-[13px] font-semibold text-fg">Active links</h3>
              <ul className="divide-y divide-line rounded-2xl border border-line">
                {active.map((l) => (
                  <li key={l.id} className="flex items-center gap-2 px-3 py-2.5">
                    <span className="min-w-0 flex-1 text-[12.5px] text-muted">
                      Until {formatDate(new Date(l.expiresAt).toISOString())}{l.hasPassword ? ' · password' : ''}{l.pending ? ` · ${l.pending} waiting` : ''}
                    </span>
                    <Button size="sm" icon={copied === l.id ? Check : Copy} onClick={() => void copy(l)}>{copied === l.id ? 'Copied' : 'Copy'}</Button>
                    <Button size="sm" icon={X} onClick={() => void revokeDropLink(l.id).then(() => { toast('Upload link turned off'); void refresh(); })}>Turn off</Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Sheet>
  );
}

/** Review queue for an album: guest uploads stay here, decrypted only in this browser, until accepted. */
export function PendingGuestUploads({ album, refreshKey, onAccepted }: { album: Album; refreshKey: number; onAccepted: () => void }) {
  const [links, setLinks] = useState<DropLink[]>([]);
  const [pending, setPending] = useState<PendingUpload[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const urls = useRef<string[]>([]);
  const toast = useUi((s) => s.toast);
  const autoAccepted = useRef(new Set<string>());

  const accept = useCallback(async (uploads: PendingUpload[], quiet = false) => {
    if (!uploads.length) return;
    setBusy(true);
    try {
      const accepted = await acceptUploads(album.id, uploads);
      const library = useLibrary.getState();
      for (const a of accepted) library.addUploaded(a.row, a.meta);
      void library.refreshAlbums();
      const ids = new Set(accepted.map((a) => a.id));
      setPending((all) => all.filter((u) => !ids.has(u.id)));
      setSelected(new Set());
      if (!quiet) toast(`Added ${pluralize(accepted.length, 'item')} from guests`);
      onAccepted();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [album.id, onAccepted, toast]);

  useEffect(() => {
    if (album.role !== 'owner') return;
    let cancelled = false;
    void (async () => {
      try {
        const l = await listDropLinks(album.id);
        if (cancelled || !l.length) return;
        const p = await listPendingUploads(album.id, l);
        if (cancelled) return;
        setLinks(l);
        setPending(p);
        const auto = p.filter((u) => l.find((x) => x.id === u.dropId)?.autoAccept && !autoAccepted.current.has(u.id));
        auto.forEach((u) => autoAccepted.current.add(u.id));
        if (auto.length) await accept(auto, true).then(() => toast(`Added ${pluralize(auto.length, 'item')} from your upload link`));
      } catch {
        /* the album still works without the queue */
      }
    })();
    return () => { cancelled = true; };
  }, [album.id, album.role, refreshKey, accept, toast]);

  // Thumbnails are decrypted here and revoked when the queue goes away.
  useEffect(() => {
    let cancelled = false;
    for (const u of pending) {
      if (thumbs[u.id] !== undefined) continue;
      void pendingThumbUrl(u).then((url) => {
        if (cancelled) { if (url) URL.revokeObjectURL(url); return; }
        if (url) urls.current.push(url);
        setThumbs((t) => ({ ...t, [u.id]: url ?? '' }));
      }).catch(() => setThumbs((t) => ({ ...t, [u.id]: '' })));
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  if (!pending.length || !links.length) return null;
  const chosen = pending.filter((u) => selected.has(u.id));
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <section className="mb-6 rounded-[22px] border border-line bg-surface p-4 sm:p-5" aria-label="Pending from guests">
      <div className="flex flex-wrap items-center gap-2">
        <Users size={18} className="text-primary" aria-hidden />
        <h2 className="mr-auto text-[15px] font-semibold text-fg">Pending from guests <span className="text-muted">({pending.length})</span></h2>
        <Button size="sm" disabled={busy || !chosen.length} onClick={() => void rejectUploads(chosen.map((u) => u.id)).then(() => { setPending((all) => all.filter((u) => !selected.has(u.id))); setSelected(new Set()); toast(`Rejected ${pluralize(chosen.length, 'upload')}`); })}>Reject</Button>
        <Button size="sm" disabled={busy || !chosen.length} onClick={() => void accept(chosen)}>Accept selected</Button>
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void accept(pending)}>Accept all</Button>
      </div>
      <ul className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-7">
        {pending.map((u) => (
          <li key={u.id}>
            <button type="button" onClick={() => toggle(u.id)} aria-pressed={selected.has(u.id)} className={cn('relative block aspect-square w-full overflow-hidden rounded-2xl bg-surface-2 text-left ring-2 ring-transparent transition', selected.has(u.id) && 'ring-primary')}>
              {thumbs[u.id] ? <img src={thumbs[u.id]} alt={u.meta.title} className="size-full object-cover" /> : <span className="grid size-full place-items-center p-2 text-center text-[11.5px] text-muted">{u.meta.fileName}</span>}
              <SelectCheck checked={selected.has(u.id)} className="absolute left-1.5 top-1.5" onDark />
            </button>
            <p className="mt-1 truncate text-[11.5px] text-muted">{u.uploaderName ? `${u.uploaderName} · ` : ''}{formatBytes(u.size)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
