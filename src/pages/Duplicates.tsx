import { useMemo, useState } from 'react';
import { Copy, Broom, Trash2 } from '../components/ui/icons';
import { useActivePhotos } from '../hooks/usePhotos';
import { usePhotoActions } from '../hooks/usePhotoActions';
import { useOpenPhoto } from '../hooks/useOpenPhoto';
import { findDuplicates } from '../utils/duplicates';
import { cn, formatBytes, formatDate, pluralize } from '../utils/format';
import { PageHeader } from '../components/layout/PageHeader';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/Dialogs';
import { EmptyState } from '../components/ui/Primitives';
import { MediaImage } from '../components/ui/MediaImage';

import { GallerySkeleton, HeaderSkeleton } from '../components/ui/Skeletons';
import { useLibrary } from '../stores/library';
export default function Duplicates() {
  const libLoaded = useLibrary((st) => st.loaded);
  const photos = useActivePhotos();
  const groups = useMemo(() => findDuplicates(photos), [photos]);
  const actions = usePhotoActions();
  const open = useOpenPhoto();
  const [keep, setKeep] = useState<Record<string, string>>({});
  const [confirmAll, setConfirmAll] = useState(false);

  const keepOf = (g: (typeof groups)[number]) => keep[g.id] ?? g.keep;
  const extras = (g: (typeof groups)[number]) => g.photos.filter((p) => p.id !== keepOf(g));
  const allExtras = groups.flatMap(extras);
  const savings = allExtras.reduce((n, p) => n + p.bytes, 0);

  if (!libLoaded) return <div className="mx-auto max-w-4xl">
      <HeaderSkeleton />
      <GallerySkeleton count={8} className="mt-8" />
    </div>;

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        className="pt-4 lg:pt-3"
        title="Duplicates"
        subtitle={groups.length ? `${pluralize(groups.length, 'group')} · ${formatBytes(savings)} can be freed` : 'Finds copies and near-identical shots'}
        actions={
          allExtras.length > 0 && (
            <Button variant="primary" icon={Broom} className="h-9 px-4 text-[13px] lg:h-10 lg:text-sm" onClick={() => setConfirmAll(true)}>
              Clean up all
            </Button>
          )
        }
      />

      {groups.length === 0 ? (
        <EmptyState icon={Copy} title="No duplicates found" description="Exact copies are also skipped automatically when you upload." />
      ) : (
        <ul className="mt-8 flex flex-col gap-8">
          {groups.map((g) => (
            <li key={g.id}>
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="text-[14px] font-semibold text-fg">
                  {g.kind === 'exact' ? 'Exact copies' : 'Look the same'} <span className="font-medium text-muted">· {g.photos.length}</span>
                </p>
                <Button size="sm" icon={Trash2} className="text-danger" onClick={() => void actions.trash(extras(g).map((p) => p.id))}>
                  Remove {extras(g).length}
                </Button>
              </div>
              <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
                {g.photos.map((p) => {
                  const kept = p.id === keepOf(g);
                  return (
                    <div key={p.id} className="w-[150px] shrink-0">
                      <button
                        type="button"
                        onClick={() => open(p.id, g.photos.map((x) => x.id))}
                        className={cn('relative block aspect-square w-full overflow-hidden rounded-[16px] bg-skeleton transition-shadow', kept && 'shadow-[0_0_0_3px_var(--primary)]')}
                      >
                        <MediaImage photo={p} variant="thumb" />
                        {kept && <span className="absolute left-2 top-2 rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-white">Keep</span>}
                      </button>
                      <p className="mt-1.5 truncate text-[12.5px] font-medium text-fg">{p.fileName}</p>
                      <p className="truncate text-[11.5px] text-muted">
                        {p.width}×{p.height} · {formatBytes(p.bytes)} · {formatDate(p.addedAt)}
                      </p>
                      {!kept && (
                        <button type="button" onClick={() => setKeep((k) => ({ ...k, [g.id]: p.id }))} className="mt-1 text-[12px] font-semibold text-primary hover:underline">
                          Keep this one
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={confirmAll}
        onClose={() => setConfirmAll(false)}
        title={`Move ${pluralize(allExtras.length, 'duplicate')} to Trash?`}
        description={`The marked photo in each group is kept. You can restore the others from Trash for 30 days. Frees ${formatBytes(savings)}.`}
        confirmLabel="Clean up"
        onConfirm={() => void actions.trash(allExtras.map((p) => p.id))}
      />
    </div>
  );
}
