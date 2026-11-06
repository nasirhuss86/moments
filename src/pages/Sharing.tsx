import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, Eye, Globe2, KeyRound, Link2, Link2Off, QrCode as QrIcon, Users } from 'lucide-react';
import { del, get } from '../services/api';
import { listShares, type OwnerShare } from '../services/share';
import { useLibrary } from '../stores/library';
import { useUi } from '../stores/ui';
import { cn, formatDate, pluralize } from '../utils/format';
import { PageHeader } from '../components/layout/PageHeader';
import { AlbumCover } from '../components/albums/AlbumCover';
import { EmptyState, SectionTitle } from '../components/ui/Primitives';
import { Sheet } from '../components/ui/Sheet';
import { ConfirmDialog } from '../components/ui/Dialogs';
import { QrCode } from '../components/sharing/QrCode';
import { ListSkeleton } from '../components/ui/Skeletons';

interface Publication {
  id: string;
  title: string;
  status: string;
  fileCount: number;
  createdAt: number;
  url: string;
}

function CopyButton({ url }: { url: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label="Copy link"
      title="Copy link"
      onClick={() => void navigator.clipboard.writeText(url).then(() => (setDone(true), setTimeout(() => setDone(false), 1500)))}
      className="ghost size-9 text-muted"
    >
      {done ? <Check size={16} className="text-primary" /> : <Copy size={16} />}
    </button>
  );
}

export default function Sharing() {
  const albums = useLibrary((s) => s.albums);
  const toast = useUi((s) => s.toast);
  const [links, setLinks] = useState<OwnerShare[] | null>(null);
  const [pubs, setPubs] = useState<Publication[]>([]);
  const [qr, setQr] = useState<OwnerShare | null>(null);
  const [revoke, setRevoke] = useState<OwnerShare | null>(null);
  const sharedAlbums = albums.filter((a) => a.memberCount > 1 || a.role !== 'owner');

  const load = useCallback(async () => {
    try {
      const [l, p] = await Promise.all([listShares(), get<{ publications: Publication[] }>('/publish')]);
      setLinks(l);
      setPubs(p.publications);
    } catch (e) {
      toast((e as Error).message);
      setLinks([]);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const active = (links ?? []).filter((l) => !l.revoked && !(l.expiresAt && l.expiresAt < Date.now()));
  const inactive = (links ?? []).filter((l) => !active.includes(l));

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader className="pt-4 lg:pt-3" title="Sharing" subtitle="Links, shared albums and public collections" />

      <section className="mt-8">
        <SectionTitle className="flex items-center gap-2">
          <Users size={16} className="text-primary" /> Shared albums
        </SectionTitle>
        {sharedAlbums.length === 0 ? (
          <p className="mt-2 text-[14px] text-muted">Open an album and choose Invite to collect photos with friends and family.</p>
        ) : (
          <ul className="no-scrollbar -mx-4 mt-3 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
            {sharedAlbums.map((a) => (
              <li key={a.id} className="w-[140px] shrink-0">
                <Link to={`/albums/${a.id}`} className="block">
                  <AlbumCover photo={a.cover} className="aspect-square rounded-[18px]" />
                  <p className="mt-2 truncate text-[14px] font-semibold text-fg">{a.title}</p>
                  <p className="truncate text-[12.5px] text-muted">
                    {pluralize(a.memberCount, 'member')} · {a.role === 'owner' ? 'You' : a.ownerName}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-10">
        <SectionTitle className="flex items-center gap-2">
          <Link2 size={16} className="text-primary" /> Links
        </SectionTitle>
        {links === null ? (
          <ListSkeleton rows={3} className="mt-2" />
        ) : links.length === 0 ? (
          <EmptyState icon={Link2} title="No links yet" description="Select photos or open an album and choose Share to create a private link." className="py-10" />
        ) : (
          <ul className="mt-2 flex flex-col">
            {[...active, ...inactive].map((l) => {
              const dead = inactive.includes(l);
              return (
                <li key={l.id} className={cn('flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors hover:bg-fg/[0.035]', dead && 'opacity-55')}>
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-primary-soft text-primary">
                    {l.kind === 'album' ? <Users size={19} /> : <Link2 size={19} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 truncate text-[14.5px] font-semibold text-fg">
                      {l.title}
                      {l.hasPassword && <KeyRound size={13} className="shrink-0 text-muted" aria-label="Password protected" />}
                    </p>
                    <p className="truncate text-[12.5px] text-muted">
                      {l.revoked ? 'Turned off' : l.expiresAt && l.expiresAt < Date.now() ? 'Expired' : l.expiresAt ? `Expires ${formatDate(new Date(l.expiresAt).toISOString())}` : 'No expiry'}
                      {' · '}
                      <Eye size={11} className="inline" /> {l.views}
                      {l.kind === 'items' ? ` · ${pluralize(l.itemCount, 'item')}` : ' · Live album'}
                      {!l.allowDownload && ' · View only'}
                    </p>
                  </div>
                  {!dead && (
                    <>
                      <CopyButton url={l.url} />
                      <button type="button" aria-label="Show QR code" title="QR code" onClick={() => setQr(l)} className="ghost size-9 text-muted">
                        <QrIcon size={16} />
                      </button>
                      <button type="button" aria-label="Turn off link" title="Turn off link" onClick={() => setRevoke(l)} className="ghost size-9 text-danger">
                        <Link2Off size={16} />
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="mt-10">
        <SectionTitle className="flex items-center gap-2">
          <Globe2 size={16} className="text-primary" /> Public collections
        </SectionTitle>
        {pubs.length === 0 ? (
          <p className="mt-2 text-[14px] text-muted">Open one of your albums and choose “Publish publicly” to make it a public collection.</p>
        ) : (
          <ul className="mt-2 flex flex-col">
            {pubs.map((p) => (
              <li key={p.id}>
                <a href={p.url} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors hover:bg-fg/[0.035]">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-primary-soft text-primary">
                    <Globe2 size={19} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14.5px] font-semibold text-fg">{p.title}</span>
                    <span className="block truncate text-[12.5px] text-muted">
                      {p.status === 'published' ? 'Public' : p.status === 'failed' ? 'Incomplete' : 'Uploading'} · {pluralize(p.fileCount, 'file')} · {formatDate(new Date(p.createdAt).toISOString())}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Sheet open={Boolean(qr)} onClose={() => setQr(null)} size="sm" title={qr?.title} description={qr?.hasPassword ? 'Viewers also need the password.' : 'Scan to open'}>
        {qr && (
          <div className="flex justify-center">
            <QrCode value={qr.url} size={220} />
          </div>
        )}
      </Sheet>
      <ConfirmDialog
        open={Boolean(revoke)}
        onClose={() => setRevoke(null)}
        danger
        title="Turn off this link?"
        description="Anyone who has it will no longer be able to open it. Your photos stay in your library."
        confirmLabel="Turn off"
        onConfirm={() => revoke && void del(`/shares/${revoke.id}`).then(load, (e) => toast((e as Error).message))}
      />
    </div>
  );
}
