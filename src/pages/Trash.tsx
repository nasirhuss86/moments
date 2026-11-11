import { useMemo, useState } from 'react';
import { CheckCircle2, RotateCcw, Trash2 } from '../components/ui/icons';
import { useLibrary } from '../stores/library';
import { useUi } from '../stores/ui';
import { useMaintenance } from '../stores/maintenance';
import { cn, daysUntilPurge, formatBytes, formatDate, pluralize } from '../utils/format';
import { MediaImage } from '../components/ui/MediaImage';
import { PageHeader } from '../components/layout/PageHeader';
import { FileBadge } from '../components/files/fileIcons';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/Dialogs';
import { EmptyState } from '../components/ui/Primitives';
import type { FileKind, Photo } from '../types';

import { HeaderSkeleton, ListSkeleton } from '../components/ui/Skeletons';
interface Row {
  id: string;
  type: 'photo' | 'file';
  name: string;
  bytes: number;
  deletedAt: string;
  photo?: Photo;
  kind?: FileKind;
}

export default function Trash() {
  const libLoaded = useLibrary((st) => st.loaded);
  const photos = useLibrary((s) => s.photos);
  const files = useLibrary((s) => s.files);
  const { restorePhotos, restoreFiles, purgePhotos, purgeFiles, emptyTrash } = useLibrary.getState();
  const toast = useUi((s) => s.toast);
  const [confirm, setConfirm] = useState<{ rows: Row[]; all?: boolean } | null>(null);
  const deleting = useMaintenance((s) => s.remaining.purge);
  const running = useMaintenance((s) => s.running);
  const [sawDeleting, setSawDeleting] = useState(false);
  if (deleting > 0 && !sawDeleting) setSawDeleting(true);

  const rows = useMemo<Row[]>(
    () =>
      [
        ...photos
          .filter((p) => p.deletedAt)
          .map((p): Row => ({ id: p.id, type: 'photo', name: p.title, bytes: p.bytes, deletedAt: p.deletedAt!, photo: p })),
        ...files
          .filter((f) => f.deletedAt)
          .map((f): Row => ({ id: f.id, type: 'file', name: f.name, bytes: f.bytes, deletedAt: f.deletedAt!, kind: f.kind })),
      ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)),
    [photos, files],
  );

  const restore = (r: Row) => {
    void (r.type === 'photo' ? restorePhotos([r.id]) : restoreFiles([r.id])).then(() => toast(`Restored “${r.name}”`));
  };

  const purge = async (list: Row[]) => {
    const photos = list.filter((r) => r.type === 'photo').map((r) => r.id);
    const files = list.filter((r) => r.type === 'file').map((r) => r.id);
    if (photos.length) await purgePhotos(photos);
    if (files.length) await purgeFiles(files);
  };

  const total = rows.reduce((n, r) => n + r.bytes, 0);

  if (!libLoaded) return <>
      <HeaderSkeleton />
      <ListSkeleton rows={5} thumb={56} className="mt-6 lg:mt-8" />
    </>;

  return (
    <>
      <PageHeader
        className="pt-4 lg:pt-3"
        title="Trash"
        subtitle={rows.length ? `${pluralize(rows.length, 'item')} · ${formatBytes(total)} · Deleted after 30 days` : 'Items are permanently deleted after 30 days'}
        actions={
          rows.length > 0 && (
            <Button icon={Trash2} className="h-9 px-4 text-[13px] text-danger lg:h-10 lg:text-sm" onClick={() => setConfirm({ rows, all: true })}>
              Empty Trash
            </Button>
          )
        }
      />

      {(deleting > 0 || sawDeleting) && (
        <p className="mt-5 flex items-center gap-2 rounded-2xl bg-surface-2 px-3.5 py-2.5 text-[13px] text-muted" aria-live="polite">
          {deleting > 0 ? (
            <>
              <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
              Deleting {pluralize(deleting, 'file')} from storage{running ? '…' : ' (continues in the background)'}
            </>
          ) : (
            <>
              <CheckCircle2 size={15} className="text-[#22a06b]" /> Deleted from storage
            </>
          )}
        </p>
      )}

      {rows.length === 0 ? (
        <EmptyState icon={Trash2} title="Trash is empty" description="Deleted photos and files stay here for 30 days before they’re removed for good." />
      ) : (
        <ul className="mt-6 flex flex-col lg:mt-8">
          {rows.map((r) => {
            const left = daysUntilPurge(r.deletedAt);
            return (
              <li key={`${r.type}-${r.id}`} className="anim-rise-in flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors hover:bg-fg/[0.035] sm:gap-4 sm:px-3">
                {r.photo ? (
                  <div className="size-14 shrink-0 overflow-hidden rounded-[14px] bg-skeleton opacity-90">
                    <MediaImage photo={r.photo} variant="thumb" />
                  </div>
                ) : (
                  <FileBadge kind={r.kind ?? 'other'} size={56} />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14.5px] font-semibold text-fg">{r.name}</p>
                  <p className="truncate text-[12.5px] text-muted">
                    Deleted {formatDate(r.deletedAt)} ·{' '}
                    <span className={cn(left <= 3 && 'font-semibold text-danger')}>{pluralize(left, 'day')} left</span>
                    <span className="hidden sm:inline"> · {formatBytes(r.bytes)}</span>
                  </p>
                </div>
                <Button size="sm" icon={RotateCcw} onClick={() => restore(r)} className="max-sm:!px-2.5" aria-label={`Restore ${r.name}`}>
                  <span className="max-sm:hidden">Restore</span>
                </Button>
                <button
                  type="button"
                  onClick={() => setConfirm({ rows: [r] })}
                  aria-label={`Delete ${r.name} permanently`}
                  title="Delete permanently"
                  className="ghost size-9 shrink-0 text-danger"
                >
                  <Trash2 size={17} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        danger
        title={confirm?.all ? 'Empty Trash?' : `Delete “${confirm?.rows[0]?.name}” permanently?`}
        description={
          confirm?.all
            ? `${pluralize(confirm.rows.length, 'item')} will be deleted forever. This can’t be undone.`
            : 'This item will be deleted forever. This can’t be undone.'
        }
        confirmLabel={confirm?.all ? 'Empty Trash' : 'Delete forever'}
        onConfirm={() => {
          if (!confirm) return;
          void (confirm.all ? emptyTrash() : purge(confirm.rows)).then(() => toast(confirm.all ? 'Trash emptied' : 'Deleted permanently'));
        }}
      />
    </>
  );
}
