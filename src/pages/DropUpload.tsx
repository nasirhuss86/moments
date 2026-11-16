import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, Clock, ImagePlus, KeyRound, Link2Off, Loader2, Lock, RotateCcw, X } from '../components/ui/icons';
import { Logo } from '../components/ui/Logo';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/Primitives';
import { parseDropFragment } from '../services/drop-crypto.mjs';
import { dropStatus, guestUploadFile, openGuestDrop, type DropStatus, type GuestDrop, type GuestUploadState } from '../services/drops';
import { formatBytes, formatDate } from '../utils/format';

interface Row { id: string; file: File; status: 'queued' | 'uploading' | 'done' | 'error'; progress: number; error?: string; state: GuestUploadState }

const PARALLEL = 2;

/**
 * Guest upload page for a "Collect photos" link. No account needed. Files are encrypted in this
 * browser to the link's public key (from the URL fragment); this page can add files but never
 * lists or downloads anything from the album.
 */
export default function DropUpload() {
  const { id = '' } = useParams();
  const fragment = useMemo(() => parseDropFragment(window.location.hash), []);
  const [status, setStatus] = useState<DropStatus | null>(null);
  const [drop, setDrop] = useState<GuestDrop | null>(null);
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(new Set<string>());
  const controllers = useRef(new Map<string, AbortController>());

  const open = async (pw: string | null, salt: string | null) => {
    if (!fragment) return;
    setBusy(true);
    setError(null);
    try {
      const opened = await openGuestDrop(id, fragment.titleKey, pw, salt);
      setDrop(opened);
      document.title = `Add photos to ${opened.title} · Moments`;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!fragment) return;
    void dropStatus(id)
      .then((st) => {
        setStatus(st);
        if (st.status === 'ok' && !st.needsPassword) void open(null, null);
      })
      .catch((e) => setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Never leave a stray upload running after the page goes away.
  useEffect(() => () => controllers.current.forEach((c) => c.abort()), []);

  const patch = (rowId: string, p: Partial<Row>) => setRows((all) => all.map((r) => (r.id === rowId ? { ...r, ...p } : r)));

  const pump = (all: Row[]) => {
    if (!drop || !fragment) return;
    const free = PARALLEL - running.current.size;
    all.filter((r) => r.status === 'queued' && !running.current.has(r.id)).slice(0, Math.max(0, free)).forEach((r) => {
      running.current.add(r.id);
      const controller = new AbortController();
      controllers.current.set(r.id, controller);
      patch(r.id, { status: 'uploading', error: undefined });
      void guestUploadFile(id, fragment.publicKey, drop, r.file, name.trim() || null, r.state, (progress) => patch(r.id, { progress }), controller.signal)
        .then(() => patch(r.id, { status: 'done', progress: 1 }))
        .catch((e) => patch(r.id, { status: 'error', error: (e as Error).name === 'AbortError' ? 'Cancelled' : (e as Error).message }))
        .finally(() => {
          running.current.delete(r.id);
          controllers.current.delete(r.id);
          setRows((latest) => {
            queueMicrotask(() => pump(latest));
            return latest;
          });
        });
    });
  };

  const add = (files: FileList | File[]) => {
    if (drop?.requireName && !name.trim()) {
      setError('Add your name first, so the owner knows who these are from.');
      return;
    }
    setError(null);
    const added = [...files].map((file): Row => ({ id: crypto.randomUUID(), file, status: 'queued', progress: 0, state: {} }));
    setRows((all) => {
      const next = [...all, ...added];
      queueMicrotask(() => pump(next));
      return next;
    });
  };

  const retry = (rowId: string) => setRows((all) => {
    const next = all.map((r) => (r.id === rowId ? { ...r, status: 'queued' as const, error: undefined } : r));
    queueMicrotask(() => pump(next));
    return next;
  });

  const shell = (children: React.ReactNode) => (
    <div className="min-h-dvh bg-bg">
      <header className="pt-safe sticky top-0 z-30 bg-bg/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-3xl items-center gap-3 px-4 sm:px-6">
          <Link to="/" aria-label="Moments"><Logo /></Link>
          <span className="ml-auto flex items-center gap-1.5 text-[12.5px] font-medium text-muted"><Lock size={13} /> Encrypted on your device</span>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 pb-16 sm:px-6">{children}</main>
    </div>
  );

  if (!fragment) return shell(<EmptyState icon={Link2Off} title="This link is incomplete" description="Open the full link the owner sent you. The part after # carries the encryption key." />);
  if (error && !status) return shell(<EmptyState icon={Link2Off} title="Can’t open this link" description={error} />);
  if (!status || (status.status === 'ok' && !status.needsPassword && !drop)) {
    return shell(error ? <EmptyState icon={Link2Off} title="Can’t open this link" description={error} /> : <div className="flex justify-center py-28 text-muted"><Loader2 className="animate-spin" /></div>);
  }
  if (status.status !== 'ok') {
    return shell(
      <EmptyState
        icon={status.status === 'expired' ? Clock : Link2Off}
        title={status.status === 'expired' ? 'This upload link has expired' : status.status === 'missing' ? 'This upload link doesn’t exist' : 'This upload link has been turned off'}
        description="Ask the person who sent it for a new link."
      />,
    );
  }
  if (!drop) {
    return shell(
      <form onSubmit={(e) => { e.preventDefault(); void open(password, status.passwordSalt); }} className="sheet-surface anim-pop-in mx-auto mt-16 flex max-w-sm flex-col items-center rounded-[28px] p-8 text-center">
        <span className="mb-5 flex size-14 items-center justify-center rounded-[20px] bg-primary-soft text-primary"><KeyRound size={24} /></span>
        <h1 className="text-[20px] font-bold tracking-[-0.02em] text-fg">Password required</h1>
        <p className="mt-1.5 text-[14px] text-muted">The owner protected this upload link.</p>
        <input type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" aria-label="Password" className="input mt-6" />
        {error && <p className="mt-3 text-[13px] font-medium text-danger">{error}</p>}
        <Button type="submit" variant="primary" size="lg" disabled={busy || !password} className="mt-5 w-full">{busy ? <Loader2 size={18} className="animate-spin" /> : 'Continue'}</Button>
      </form>,
    );
  }

  const done = rows.filter((r) => r.status === 'done').length;
  const active = rows.some((r) => r.status === 'queued' || r.status === 'uploading');
  const finished = rows.length > 0 && !active && rows.every((r) => r.status === 'done');

  return shell(
    <>
      <div className="pb-6 pt-8 lg:pt-12">
        <p className="text-[13px] font-semibold text-primary">You’re invited to add photos</p>
        <h1 className="mt-1 break-words text-[28px] font-extrabold leading-tight tracking-[-0.035em] text-fg lg:text-[34px]">{drop.title}</h1>
        <p className="mt-2 text-[14px] text-muted">
          You can add photos and videos, but you won’t see the album or anyone else’s uploads. The owner reviews everything before it appears. Link open until {formatDate(new Date(drop.expiresAt).toISOString())}.
        </p>
      </div>

      {finished ? (
        <div className="sheet-surface anim-pop-in flex flex-col items-center rounded-[28px] p-8 text-center">
          <span className="mb-4 flex size-14 items-center justify-center rounded-[20px] bg-primary-soft text-primary"><CheckCircle2 size={26} /></span>
          <h2 className="text-[20px] font-bold text-fg">Upload finished</h2>
          <p className="mt-1.5 text-[14px] text-muted">{done === 1 ? '1 file was' : `${done} files were`} sent. The owner will see them after reviewing.</p>
          <Button className="mt-5" onClick={() => input.current?.click()}>Add more</Button>
        </div>
      ) : (
        <>
          <label className="mb-4 block">
            <span className="mb-1.5 block text-[13px] font-semibold text-fg">Your name {drop.requireName ? '' : <span className="font-normal text-muted">(optional)</span>}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" placeholder="So the owner knows who these are from" className="input" disabled={rows.length > 0} />
          </label>
          <button
            type="button"
            onClick={() => input.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) add(e.dataTransfer.files); }}
            className={`flex w-full flex-col items-center justify-center rounded-[24px] border-2 border-dashed px-6 py-12 text-center transition-colors ${dragging ? 'border-primary bg-primary-soft' : 'border-line bg-surface hover:border-primary/60'}`}
          >
            <span className="mb-3 flex size-12 items-center justify-center rounded-[18px] bg-primary-soft text-primary"><ImagePlus size={22} /></span>
            <span className="text-[16px] font-semibold text-fg">Choose photos and videos</span>
            <span className="mt-1 text-[13px] text-muted">or drag them here · up to {drop.maxFiles} files, {formatBytes(drop.maxBytes)} in total</span>
          </button>
        </>
      )}
      <input ref={input} type="file" multiple accept="image/*,video/*" className="hidden" onChange={(e) => { if (e.target.files?.length) add(e.target.files); e.target.value = ''; }} />
      {error && <p className="mt-3 text-[13px] font-medium text-danger" role="alert">{error}</p>}

      {rows.length > 0 && (
        <ul className="mt-6 divide-y divide-line rounded-[22px] border border-line bg-surface" aria-label="Uploads">
          {rows.map((r) => (
            <li key={r.id} className="flex min-w-0 items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium text-fg">{r.file.name}</p>
                {r.status === 'error' ? (
                  <p className="mt-0.5 text-[12.5px] text-danger">{r.error}</p>
                ) : (
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(r.progress * 100)} aria-label={`${r.file.name} progress`}>
                    <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.round(r.progress * 100)}%` }} />
                  </div>
                )}
              </div>
              <span className="w-16 shrink-0 text-right text-[12.5px] tabular-nums text-muted">{formatBytes(r.file.size)}</span>
              {r.status === 'done' && <CheckCircle2 size={18} className="shrink-0 text-primary" aria-label="Uploaded" />}
              {r.status === 'error' && <Button size="sm" icon={RotateCcw} onClick={() => retry(r.id)}>Retry</Button>}
              {(r.status === 'uploading' || r.status === 'queued') && (
                <button type="button" aria-label={`Cancel ${r.file.name}`} className="shrink-0 text-muted hover:text-fg" onClick={() => { controllers.current.get(r.id)?.abort(); if (r.status === 'queued') patch(r.id, { status: 'error', error: 'Cancelled' }); }}>
                  {r.status === 'uploading' ? <Loader2 size={18} className="animate-spin" /> : <X size={18} />}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>,
  );
}
