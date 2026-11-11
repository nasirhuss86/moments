import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, CloudCog, RefreshCw, ShieldCheck } from '../components/ui/icons';
import { useProcessing } from '../stores/processing';
import { useLibrary } from '../stores/library';
import { useUploads } from '../stores/uploads';
import { cn, formatBytes, pluralize } from '../utils/format';
import { PageHeader } from '../components/layout/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/Primitives';
import { MediaImage } from '../components/ui/MediaImage';
import { FileBadge } from '../components/files/fileIcons';

function elapsed(since: number, now: number) {
  const s = Math.max(0, Math.round((now - since) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/**
 * Files storage is still processing. Uploads are complete and safe at this
 * point; storage just hasn't started serving every chunk yet. The page polls
 * the server, which re-checks storage on each poll.
 */
export default function Processing() {
  const items = useProcessing((s) => s.items);
  const poll = useProcessing((s) => s.poll);
  const photos = useLibrary((s) => s.photos);
  const files = useLibrary((s) => s.files);
  const uploading = useUploads((s) => s.items.filter((i) => i.status === 'uploading' || i.status === 'preparing' || i.status === 'queued').length);
  const [now, setNow] = useState(Date.now());
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const rows = useMemo(
    () =>
      Object.values(items)
        .map((e) => ({ e, photo: photos.find((p) => p.id === e.id), file: files.find((f) => f.id === e.id) }))
        .sort((a, b) => b.e.since - a.e.since),
    [items, photos, files],
  );
  const total = rows.reduce((n, r) => n + r.e.total, 0);
  const done = rows.reduce((n, r) => n + r.e.confirmed, 0);

  const checkNow = async () => {
    setChecking(true);
    await poll();
    setChecking(false);
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        className="pt-4 lg:pt-3"
        title="Processing"
        subtitle={rows.length ? `${pluralize(rows.length, 'item')} · finishing up in the cloud` : 'Everything is available'}
        actions={
          rows.length > 0 && (
            <Button size="sm" icon={RefreshCw} onClick={() => void checkNow()} disabled={checking} className={cn('h-9 lg:h-10 lg:px-4', checking && '[&_svg]:animate-spin')}>
              Check now
            </Button>
          )
        }
      />

      <div className="mt-6 flex gap-3.5 rounded-[20px] bg-surface p-4 shadow-[0_0_0_1px_var(--border)]">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
          <ShieldCheck size={19} />
        </span>
        <div className="text-[13.5px] leading-relaxed text-muted">
          <p className="font-semibold text-fg">Your uploads are complete and safe.</p>
          After a file arrives, storage takes a minute or two (sometimes longer when it’s busy) to finish processing it. You can already see these
          photos on this device. Other devices and shared links pick them up as soon as processing finishes.
        </div>
      </div>

      {uploading > 0 && (
        <p className="mt-4 text-[13px] text-muted">
          {pluralize(uploading, 'file')} still uploading. They’ll appear here when the upload finishes.
        </p>
      )}

      {rows.length === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title="Nothing is processing"
          description="Every upload is available on all your devices."
          action={
            <Link to="/" className="glass glass-primary h-10 px-[18px] text-sm font-semibold">
              Back to Photos
            </Link>
          }
        />
      ) : (
        <>
          <div className="mt-7 flex items-center gap-3">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-primary-soft" role="progressbar" aria-valuenow={total ? Math.round((done / total) * 100) : 0} aria-valuemin={0} aria-valuemax={100} aria-label="Overall processing">
              <div className="h-full rounded-full bg-primary transition-[width] duration-700" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
            </div>
            <span className="shrink-0 text-[12.5px] font-semibold tabular-nums text-muted">
              {done}/{total} chunks ready
            </span>
          </div>

          <ul className="mt-4 flex flex-col">
            {rows.map(({ e, photo, file }) => {
              const pct = e.total ? e.confirmed / e.total : 0;
              const name = photo?.title ?? file?.name ?? 'Upload';
              return (
                <li key={e.id} className="flex items-center gap-3.5 rounded-2xl px-2 py-2.5 transition-colors hover:bg-fg/[0.03]">
                  <div className="relative size-14 shrink-0 overflow-hidden rounded-[14px] bg-skeleton">
                    {photo ? <MediaImage photo={photo} variant="thumb" /> : <FileBadge kind={file?.kind ?? 'other'} size={56} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14.5px] font-semibold text-fg">{name}</p>
                    <p className="flex items-center gap-1.5 text-[12.5px] text-muted">
                      <CloudCog size={13} className="animate-pulse text-[#d99a1e]" aria-hidden />
                      Processing for {elapsed(e.since, now)}
                      {(photo ?? file) && <span className="hidden sm:inline">· {formatBytes((photo?.bytes ?? file?.bytes) || 0)}</span>}
                    </p>
                    <div className="mt-2 h-1 overflow-hidden rounded-full bg-primary-soft">
                      <div className="h-full rounded-full bg-[#f5b83d] transition-[width] duration-700" style={{ width: `${Math.max(6, pct * 100)}%` }} />
                    </div>
                  </div>
                  <span className="w-14 shrink-0 text-right text-[12.5px] font-semibold tabular-nums text-muted">
                    {e.confirmed}/{e.total}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-4 text-center text-[12.5px] text-subtle">Checking automatically every few seconds.</p>
        </>
      )}
    </div>
  );
}
