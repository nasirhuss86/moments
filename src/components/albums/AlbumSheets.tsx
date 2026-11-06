import { useEffect, useState } from 'react';
import { ExternalLink, Globe2, Loader2, UserMinus, UserPlus } from 'lucide-react';
import { del, post } from '../../services/api';
import { keyring } from '../../services/keyring';
import { loadVariant } from '../../services/media';
import { b64u, exportRaw, randomToken } from '../../services/vault';
import { useSession } from '../../stores/session';
import { useUi } from '../../stores/ui';
import type { Album, Photo } from '../../types';
import { cn, formatDate, pluralize } from '../../utils/format';
import { Sheet } from '../ui/Sheet';
import { Button } from '../ui/Button';
import { Avatar, Segmented } from '../ui/Primitives';
import { Field } from '../ui/Dialogs';
import { LinkResult } from '../sharing/LinkResult';

export interface Member {
  userId: string;
  name: string;
  role: 'owner' | 'editor' | 'viewer';
  joinedAt: number;
}

const ROLE_LABEL = { owner: 'Owner', editor: 'Can add photos', viewer: 'Can view' } as const;

/** Creates an invite link. The album key is in the URL fragment; the server stores only a hash of the token. */
export function InviteSheet({ album, open, onClose }: { album: Album; open: boolean; onClose: () => void }) {
  const [role, setRole] = useState<'editor' | 'viewer'>('editor');
  const [expiry, setExpiry] = useState('7');
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useUi((s) => s.toast);

  useEffect(() => {
    if (open) setUrl(null);
  }, [open]);

  const create = async () => {
    setBusy(true);
    try {
      const token = randomToken(24);
      await post(`/albums/${album.id}/invites`, { token, role, expiresAt: Number(expiry) ? Date.now() + Number(expiry) * 86_400_000 : null });
      setUrl(`${window.location.origin}/invite/${token}#${b64u(await exportRaw(keyring.album(album.id)))}`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="sm"
      title={url ? 'Invite link ready' : `Invite people to “${album.title}”`}
      description={url ? 'People who open this link can join after signing in to Moments.' : 'Members see every photo in the album and can comment.'}
      footer={
        url ? (
          <Button variant="primary" size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" size="lg" icon={UserPlus} disabled={busy} className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={() => void create()}>
              Create invite link
            </Button>
          </>
        )
      }
    >
      {url ? (
        <LinkResult url={url} title={`Join “${album.title}” on Moments`} />
      ) : (
        <div className="flex flex-col gap-5">
          <Field label="People who join">
            <Segmented
              label="Role"
              value={role}
              onChange={setRole}
              options={[
                { value: 'editor', label: 'Can add photos' },
                { value: 'viewer', label: 'View only' },
              ]}
            />
          </Field>
          <Field label="Link works for">
            <Segmented
              label="Expiry"
              value={expiry}
              onChange={setExpiry}
              options={[
                { value: '1', label: '1 day' },
                { value: '7', label: '7 days' },
                { value: '30', label: '30 days' },
                { value: '0', label: 'Always' },
              ]}
            />
          </Field>
        </div>
      )}
    </Sheet>
  );
}

export function MembersSheet({
  album,
  members,
  open,
  onClose,
  onChanged,
  onInvite,
}: {
  album: Album;
  members: Member[];
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
  onInvite: () => void;
}) {
  const me = useSession((s) => s.account?.id);
  const toast = useUi((s) => s.toast);
  const isOwner = album.role === 'owner';

  const remove = async (m: Member) => {
    try {
      await del(`/albums/${album.id}/members/${m.userId}`);
      toast(`${m.name} was removed`);
      onChanged();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} size="sm" title="Members" description={pluralize(members.length, 'person', 'people')}>
      <ul className="-mx-2 flex flex-col">
        {members.map((m) => (
          <li key={m.userId} className="flex items-center gap-3 rounded-2xl px-2 py-2">
            <Avatar name={m.name} size={40} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14.5px] font-semibold text-fg">
                {m.name}
                {m.userId === me && <span className="font-medium text-muted"> (you)</span>}
              </p>
              <p className="text-[12.5px] text-muted">
                {ROLE_LABEL[m.role]} · joined {formatDate(new Date(m.joinedAt).toISOString())}
              </p>
            </div>
            {isOwner && m.role !== 'owner' && (
              <button type="button" onClick={() => void remove(m)} aria-label={`Remove ${m.name}`} title="Remove" className="ghost size-9 text-danger">
                <UserMinus size={17} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {isOwner && (
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <Button
            icon={UserPlus}
            variant="primary"
            className="flex-1"
            onClick={() => {
              onClose();
              onInvite();
            }}
          >
            Invite people
          </Button>
          <Button
            className="flex-1"
            onClick={() =>
              void post(`/albums/${album.id}/invites/revoke`)
                .then(() => toast('All invite links turned off'))
                .catch((e) => toast((e as Error).message))
            }
          >
            Turn off invite links
          </Button>
        </div>
      )}
    </Sheet>
  );
}

const LICENSES = [
  { value: 'cc-by', label: 'CC BY 4.0', hint: 'Anyone can reuse with credit' },
  { value: 'cc-by-sa', label: 'CC BY-SA 4.0', hint: 'Reuse with credit, share alike' },
  { value: 'cc-by-nc', label: 'CC BY-NC 4.0', hint: 'Non-commercial reuse with credit' },
  { value: 'cc0', label: 'CC0', hint: 'Public domain, no conditions' },
  { value: 'all-rights-reserved', label: 'All rights reserved', hint: 'Viewable, not licensed for reuse' },
];

/**
 * Publish to Internet Archive: decrypts your originals on this device and
 * uploads them as a new public, searchable archive.org item.
 */
export function PublishSheet({ album, photos, open, onClose }: { album: Album; photos: Photo[]; open: boolean; onClose: () => void }) {
  const account = useSession((s) => s.account);
  const mine = photos.filter((p) => p.access.type === 'own' || p.ownerId === account?.id);
  const [title, setTitle] = useState(album.title);
  const [description, setDescription] = useState(album.description ?? '');
  const [license, setLicense] = useState('cc-by');
  const [ack, setAck] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(album.title);
    setDescription(album.description ?? '');
    setAck(false);
    setProgress(null);
    setResult(null);
    setError(null);
  }, [open, album.title, album.description]);

  const publish = async () => {
    setError(null);
    setProgress({ done: 0, total: mine.length });
    let pubId: string | null = null;
    try {
      const created = await post<{ id: string; url: string }>('/publish', { albumId: album.id, title, description, license, creator: account?.name ?? 'Moments user' });
      pubId = created.id;
      const used = new Set<string>();
      for (let i = 0; i < mine.length; i++) {
        const p = mine[i];
        const blob = await loadVariant(p, 'orig');
        let name = p.fileName;
        for (let n = 2; used.has(name); n++) name = p.fileName.replace(/(\.[^.]+)?$/, ` (${n})$1`);
        used.add(name);
        const res = await fetch(`/api/publish/${created.id}/files?name=${encodeURIComponent(name)}`, {
          method: 'PUT',
          headers: { 'x-moments': '1', 'content-type': p.mimeType || 'application/octet-stream' },
          body: blob,
          credentials: 'same-origin',
        });
        if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Upload failed');
        setProgress({ done: i + 1, total: mine.length });
      }
      await post(`/publish/${created.id}/complete`, {});
      setResult(created.url);
    } catch (e) {
      if (pubId) void post(`/publish/${pubId}/complete`, { failed: true }).catch(() => {});
      setError((e as Error).message);
      setProgress(null);
    }
  };

  const busy = Boolean(progress) && !result;
  return (
    <Sheet
      open={open}
      onClose={busy ? () => {} : onClose}
      hideClose={busy}
      size="sm"
      title={
        <span className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-xl bg-primary-soft text-primary">
            <Globe2 size={18} />
          </span>
          {result ? 'Published' : 'Publish publicly'}
        </span>
      }
      description={result ? 'The public page may take a few minutes to appear.' : `${pluralize(mine.length, 'photo')} of yours will become a public collection anyone can find.`}
      footer={
        result ? (
          <>
            <Button size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={onClose}>
              Close
            </Button>
            <a href={result} target="_blank" rel="noreferrer" className="glass glass-primary h-12 w-full gap-2 px-6 text-[15px] font-semibold sm:h-10 sm:w-auto sm:text-sm">
              Open public page <ExternalLink size={15} />
            </a>
          </>
        ) : (
          <>
            <Button size="lg" disabled={busy} className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" size="lg" disabled={busy || !ack || !title.trim() || !mine.length} className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={() => void publish()}>
              {busy ? <Loader2 size={17} className="animate-spin" /> : 'Publish publicly'}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <LinkResult url={result} title={title} />
      ) : busy ? (
        <div className="py-6">
          <p className="mb-3 text-[14px] font-medium text-fg">
            Decrypting and uploading {progress!.done}/{progress!.total}…
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-primary-soft">
            <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${(progress!.done / Math.max(1, progress!.total)) * 100}%` }} />
          </div>
          <p className="mt-3 text-[12.5px] text-muted">Keep this tab open until it finishes.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <Field label="Title">
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
          </Field>
          <Field label="Description">
            <textarea className="input resize-none py-3" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={5000} />
          </Field>
          <Field label="License">
            <div className="flex flex-col gap-1.5">
              {LICENSES.map((l) => (
                <label key={l.value} className={cn('flex cursor-pointer items-center gap-3 rounded-2xl px-3 py-2.5 transition-colors', license === l.value ? 'bg-primary-soft' : 'hover:bg-fg/[0.04]')}>
                  <input type="radio" name="license" value={l.value} checked={license === l.value} onChange={() => setLicense(l.value)} className="accent-[#4938f5]" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-semibold text-fg">{l.label}</span>
                    <span className="block text-[12px] text-muted">{l.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </Field>
          {mine.length < photos.length && <p className="text-[12.5px] text-muted">Only photos you added are published. Other members’ photos stay private.</p>}
          <label className="flex cursor-pointer gap-3 rounded-2xl bg-[#fff6e5] p-3.5 text-[13px] leading-snug text-[#7a4b00] dark:bg-[#f5b83d]/10 dark:text-[#f8cf7a]">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[#4938f5]" />
            <span>
              <b>These photos will be public and unencrypted</b>, including their original files and any location data inside them. Public collections are meant to be permanent.
            </span>
          </label>
          {error && <p className="text-[13px] font-medium text-danger">{error}</p>}
        </div>
      )}
    </Sheet>
  );
}
