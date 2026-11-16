import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Clock, Download, FileText, KeyRound, Link2Off, Loader2, Lock, Play } from '../components/ui/icons';
import { openShare, shareStatus, type OpenedShare, type ShareStatus } from '../services/share';
import { downloadZip } from '../services/zip';
import { reportShareDownload } from '../services/notifications';
import { useUi } from '../stores/ui';
import { formatDate, pluralize } from '../utils/format';
import { Logo } from '../components/ui/Logo';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/Primitives';
import { PhotoFeed } from '../components/gallery/PhotoFeed';
import { PhotoViewer } from '../components/photo-viewer/PhotoViewer';
import { Slideshow } from '../components/photo-viewer/Slideshow';
import { Toaster } from '../components/ui/Toaster';
import { FilePreview } from '../components/files/FilePreview';

/** A shared link, opened by anyone (no account). Everything is decrypted in this browser. */
export default function SharePublic() {
  const { id = '' } = useParams();
  const fragmentKey = useMemo(() => window.location.hash.slice(1) || null, []);
  const [status, setStatus] = useState<ShareStatus | null>(null);
  const [share, setShare] = useState<OpenedShare | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zipProgress, setZipProgress] = useState<string | null>(null);
  const setViewerSource = useUi((s) => s.setViewerSource);
  const startSlideshow = useUi((s) => s.startSlideshow);
  const openFilePreview = useUi((s) => s.openFilePreview);

  const open = async (pw: string | null, st: ShareStatus) => {
    setBusy(true);
    setError(null);
    try {
      const s = await openShare(id, fragmentKey, pw, st.passwordSalt ?? null);
      setShare(s);
      setViewerSource(s.photos);
      document.title = `${s.title} · Moments`;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void shareStatus(id)
      .then((st) => {
        setStatus(st);
        if (st.status === 'ok' && !st.needsPassword) void open(null, st);
      })
      .catch((e) => setError((e as Error).message));
    return () => setViewerSource([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const saveAll = async () => {
    if (!share) return;
    try {
      setZipProgress('Preparing…');
      await downloadZip(share.title, share.photos, (d, t) => setZipProgress(`Decrypting ${d}/${t}…`));
      reportShareDownload(share.photos);
    } catch (e) {
      useUi.getState().toast((e as Error).message);
    } finally {
      setZipProgress(null);
    }
  };

  const shell = (children: React.ReactNode) => (
    <div className="min-h-dvh bg-bg">
      <header className="pt-safe sticky top-0 z-30 bg-bg/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-3 px-4 sm:px-6 lg:px-8">
          <Link to="/" aria-label="Moments">
            <Logo />
          </Link>
          <span className="ml-auto hidden items-center gap-1.5 text-[12.5px] font-medium text-muted sm:flex">
            <Lock size={13} /> End-to-end encrypted
          </span>
          <Link to="/signup" className="glass ml-auto h-9 px-4 text-[13px] font-semibold sm:ml-3">
            Get Moments
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-[1600px] px-4 pb-16 sm:px-6 lg:px-8">{children}</main>
      <PhotoViewer />
      <Slideshow />
      <FilePreview />
      <Toaster />
    </div>
  );

  if (error && !status?.needsPassword) {
    return shell(<EmptyState icon={Link2Off} title="Can’t open this link" description={error} />);
  }
  if (!status || (status.status === 'ok' && !status.needsPassword && !share)) {
    return shell(
      <div className="flex justify-center py-28 text-muted">
        <Loader2 className="animate-spin" />
      </div>,
    );
  }
  if (status.status !== 'ok') {
    return shell(
      <EmptyState
        icon={status.status === 'expired' ? Clock : Link2Off}
        title={status.status === 'expired' ? 'This link has expired' : status.status === 'consumed' ? 'This one-time link has been used' : 'This link has been turned off'}
        description={status.status === 'consumed' ? 'The owner set this document link to open once. Ask them for a new link if you still need access.' : 'Ask the person who shared it for a new link.'}
      />,
    );
  }
  if (!share) {
    return shell(
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void open(password, status);
        }}
        className="sheet-surface anim-pop-in mx-auto mt-16 flex max-w-sm flex-col items-center rounded-[28px] p-8 text-center"
      >
        <span className="mb-5 flex size-14 items-center justify-center rounded-[20px] bg-primary-soft text-primary">
          <KeyRound size={24} />
        </span>
        <h1 className="text-[20px] font-bold tracking-[-0.02em] text-fg">Password required</h1>
        <p className="mt-1.5 text-[14px] text-muted">{status.ownerName} protected this link.</p>
        <input
          type="password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          aria-label="Password"
          className="input mt-6"
        />
        {error && <p className="mt-3 text-[13px] font-medium text-danger">{error}</p>}
        <Button type="submit" variant="primary" size="lg" disabled={busy || !password} className="mt-5 w-full">
          {busy ? <Loader2 size={18} className="animate-spin" /> : 'Open'}
        </Button>
      </form>,
    );
  }

  const stills = share.photos.filter((p) => !p.isVideo);
  const itemCount = share.photos.length + share.files.length;
  return shell(
    <>
      <div className="flex flex-col gap-4 pb-6 pt-6 sm:flex-row sm:items-end sm:justify-between lg:pt-10">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-primary">Shared by {share.ownerName}</p>
          <h1 className="mt-1 truncate text-[30px] font-extrabold leading-tight tracking-[-0.035em] text-fg lg:text-[38px]">{share.title}</h1>
          <p className="mt-1.5 text-[14px] text-muted">
            {pluralize(itemCount, 'item')}
            {share.expiresAt ? ` · Link expires ${formatDate(new Date(share.expiresAt).toISOString())}` : ''}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          {stills.length > 1 && (
            <Button icon={Play} onClick={() => startSlideshow(stills, 0, share.title)}>
              Slideshow
            </Button>
          )}
          {share.allowDownload && share.photos.length > 0 && (
            <Button variant="primary" icon={zipProgress ? Loader2 : Download} disabled={Boolean(zipProgress)} onClick={() => void saveAll()} className={zipProgress ? '[&_svg]:animate-spin' : ''}>
              {zipProgress ?? (share.photos.length > 1 ? 'Download all' : 'Download')}
            </Button>
          )}
        </div>
      </div>
      {share.files.length > 0 && <section className="mb-5 rounded-[22px] border border-line bg-surface p-4 sm:p-5"><h2 className="text-[15px] font-semibold text-fg">Shared documents</h2><div className="mt-3 divide-y divide-line">{share.files.map((file, index) => <div key={file.id} className="flex min-w-0 items-center gap-3 py-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary"><FileText size={19} /></span><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-fg">{file.name}</p><p className="mt-0.5 text-xs text-muted">{file.mimeType} · {file.bytes.toLocaleString()} bytes</p></div><Button size="sm" variant="primary" onClick={() => openFilePreview(share.files, index)}>Open</Button></div>)}</div></section>}
      {share.photos.length > 0 && <PhotoFeed photos={share.photos} groupBy="none" layout="mosaic" empty={<EmptyState icon={Link2Off} title="Nothing here yet" description="The owner hasn’t added photos to this link." />} />}
      {itemCount === 0 && <EmptyState icon={Link2Off} title="Nothing here yet" description="The owner hasn’t added items to this link." />}
      {share.watermark && <div aria-hidden className="pointer-events-none fixed inset-0 z-[65] grid select-none grid-cols-2 gap-y-32 overflow-hidden opacity-[0.12] sm:grid-cols-3">{Array.from({ length: 12 }, (_, index) => <span key={index} className="rotate-[-28deg] self-center whitespace-nowrap text-[13px] font-semibold tracking-wide text-fg">Shared by @{share.ownerName} · {formatDate(new Date().toISOString())}</span>)}</div>}
    </>,
  );
}
