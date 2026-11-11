import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Loader2, Link2Off, Users } from '../components/ui/icons';
import { get, post } from '../services/api';
import { decryptJson, fromB64u, importAes, keystore, wrapRaw } from '../services/vault';
import { useSession } from '../stores/session';
import { useLibrary } from '../stores/library';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/Primitives';
import { Logo } from '../components/ui/Logo';

const PENDING = 'moments-pending-invite';

/** Shared-album invite: /invite/<token>#<album key>. */
export default function Invite() {
  const { token = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const status = useSession((s) => s.status);
  const [key] = useState(() => {
    const k = window.location.hash.slice(1) || sessionStorage.getItem(`${PENDING}:${token}`) || '';
    // Survives the sign-in round trip (fragments aren't kept by redirects).
    if (k) sessionStorage.setItem(`${PENDING}:${token}`, k);
    return k;
  });
  const [info, setInfo] = useState<{ albumId: string; title: string; role: string; inviterName: string; expired: boolean; alreadyMember: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status !== 'ready') return;
    if (!key) {
      setError('This invite link is incomplete. Ask for it again.');
      return;
    }
    void (async () => {
      try {
        const r = await get<{ albumId: string; encMeta: string; role: string; inviterName: string; expired: boolean; alreadyMember: boolean }>(`/invites/${token}`);
        const albumKey = await importAes(fromB64u(key));
        const { title } = await decryptJson<{ title: string }>(albumKey, r.encMeta);
        setInfo({ ...r, title });
      } catch (e) {
        setError((e as Error).message.includes('decrypt') || (e as Error).name === 'OperationError' ? 'This invite link doesn’t match the album.' : (e as Error).message);
      }
    })();
  }, [status, token, key]);

  if (status === 'signedOut') return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;

  const join = async () => {
    if (!info) return;
    setBusy(true);
    try {
      if (!info.alreadyMember) {
        await post(`/invites/${token}/accept`, { wrappedAlbumKey: await wrapRaw(fromB64u(key), keystore.vault()) });
      }
      sessionStorage.removeItem(`${PENDING}:${token}`);
      await useLibrary.getState().refreshAlbums();
      navigate(`/albums/${info.albumId}`, { replace: true });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-sidebar px-4">
      {error ? (
        <EmptyState icon={Link2Off} title="Can’t join this album" description={error} />
      ) : !info ? (
        <Loader2 className="animate-spin text-muted" />
      ) : (
        <div className="sheet-surface anim-pop-in w-full max-w-sm rounded-[30px] p-8 text-center">
          <div className="flex justify-center">
            <Logo />
          </div>
          <span className="mx-auto mt-7 flex size-16 items-center justify-center rounded-[22px] bg-primary-soft text-primary">
            <Users size={28} />
          </span>
          <p className="mt-5 text-[14px] text-muted">{info.inviterName} invited you to</p>
          <h1 className="mt-1 text-[24px] font-extrabold tracking-[-0.03em] text-fg">{info.title}</h1>
          <p className="mt-2 text-[13.5px] text-muted">{info.role === 'editor' ? 'You’ll be able to view, add photos and comment.' : 'You’ll be able to view and comment.'}</p>
          {info.expired ? (
            <p className="mt-6 text-[14px] font-medium text-danger">This invite has expired.</p>
          ) : (
            <Button variant="primary" size="lg" className="mt-7 w-full" disabled={busy} onClick={() => void join()}>
              {busy ? <Loader2 size={18} className="animate-spin" /> : info.alreadyMember ? 'Open album' : 'Join album'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
