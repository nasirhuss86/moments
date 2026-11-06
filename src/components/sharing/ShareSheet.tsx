import { useEffect, useState } from 'react';
import { Download, KeyRound, Link2 } from 'lucide-react';
import { useUi } from '../../stores/ui';
import { useLibrary } from '../../stores/library';
import { createShare } from '../../services/share';
import { pluralize } from '../../utils/format';
import { Sheet } from '../ui/Sheet';
import { Button } from '../ui/Button';
import { Segmented } from '../ui/Primitives';
import { Field } from '../ui/Dialogs';
import { LinkResult } from './LinkResult';

const EXPIRY = [
  { value: '0', label: 'Never' },
  { value: '1', label: '1 day' },
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
];

function Toggle({ checked, onChange, label, hint, icon: Icon }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string; icon: typeof Download }) {
  return (
    <label className="flex cursor-pointer items-center gap-3.5 py-1">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-primary-soft text-primary">
        <Icon size={17} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14.5px] font-semibold text-fg">{label}</span>
        <span className="block text-[12.5px] text-muted">{hint}</span>
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden
        className="relative h-[30px] w-[50px] shrink-0 rounded-full bg-surface-3 transition-colors after:absolute after:left-[3px] after:top-[3px] after:size-6 after:rounded-full after:bg-white after:shadow-[0_2px_6px_rgb(0_0_0/0.2)] after:transition-transform peer-checked:bg-primary peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2"
      />
    </label>
  );
}

/** Create a share link for photos or an album: expiry, password, download permission, QR. */
export function ShareSheet() {
  const target = useUi((s) => s.shareTarget);
  const close = useUi((s) => s.closeShare);
  const clearSelection = useUi((s) => s.clearSelection);
  const albums = useLibrary((s) => s.albums);
  const photos = useLibrary((s) => s.photos);
  const [expiry, setExpiry] = useState('0');
  const [allowDownload, setAllowDownload] = useState(true);
  const [usePassword, setUsePassword] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setExpiry('0');
    setAllowDownload(true);
    setUsePassword(false);
    setPassword('');
    setError(null);
    setUrl(null);
  }, [target]);

  const album = target?.type === 'album' ? albums.find((a) => a.id === target.albumId) : undefined;
  const count = target?.type === 'items' ? target.ids.length : (album?.itemCount ?? 0);
  const firstTitle = target?.type === 'items' ? photos.find((p) => p.id === target.ids[0])?.title : undefined;
  const title = album?.title ?? (count === 1 && firstTitle ? firstTitle : `${pluralize(count, 'photo')}`);

  const create = async () => {
    if (!target) return;
    if (usePassword && password.length < 4) return setError('Use at least 4 characters for the password.');
    setBusy(true);
    setError(null);
    try {
      setUrl(await createShare(target, { title, allowDownload, expiresInDays: Number(expiry) || null, password: usePassword ? password : null }));
      clearSelection();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={Boolean(target)}
      onClose={close}
      size="sm"
      title={url ? 'Link ready' : `Share ${target?.type === 'album' ? 'album' : title}`}
      description={
        url
          ? usePassword
            ? 'Send the password separately. Anyone with both can view.'
            : 'Anyone with this link can view. The key is inside the link, so Moments can’t see your photos.'
          : target?.type === 'album'
            ? `Live link to “${album?.title}”: new photos show up automatically.`
            : `${pluralize(count, 'item')} · end-to-end encrypted`
      }
      footer={
        url ? (
          <Button variant="primary" size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={close}>
            Done
          </Button>
        ) : (
          <>
            <Button size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" size="lg" icon={Link2} disabled={busy} className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={() => void create()}>
              {busy ? 'Creating…' : 'Create link'}
            </Button>
          </>
        )
      }
    >
      {url ? (
        <LinkResult url={url} title={title} />
      ) : (
        <div className="flex flex-col gap-5">
          <Field label="Link expires">
            <Segmented label="Link expires" value={expiry} onChange={setExpiry} options={EXPIRY} />
          </Field>
          <div className="flex flex-col gap-3">
            <Toggle checked={allowDownload} onChange={setAllowDownload} icon={Download} label="Allow downloads" hint="Viewers can save the originals" />
            <Toggle checked={usePassword} onChange={setUsePassword} icon={KeyRound} label="Require a password" hint="The link alone won’t open it" />
            {usePassword && (
              <input
                data-autofocus
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Link password"
                className="input"
                aria-label="Link password"
              />
            )}
          </div>
          {error && <p className="text-[13px] font-medium text-danger">{error}</p>}
        </div>
      )}
    </Sheet>
  );
}
