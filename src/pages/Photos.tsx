import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, CloudUpload, Film, Heart, ImageOff, ImagePlus, Lock, MapPin, Smartphone } from '../components/ui/icons';
import { applyFilter, useActivePhotos } from '../hooks/usePhotos';
import { useUi } from '../stores/ui';
import { useLibrary } from '../stores/library';
import type { Filter } from '../types';
import { pickAndUpload } from '../utils/pick';
import { LayoutSwitcher, PageHeader } from '../components/layout/PageHeader';
import { FilterChips, filterLabel } from '../components/gallery/FilterChips';
import { PhotoFeed } from '../components/gallery/PhotoFeed';
import { SelectionBar } from '../components/gallery/SelectionBar';
import { MemoriesRail } from '../components/gallery/MemoriesRail';
import { ProcessingBanner } from '../components/gallery/ProcessingBanner';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/Primitives';
import { MediaImage } from '../components/ui/MediaImage';
import { GallerySkeleton } from '../components/ui/Skeletons';

const SUBTITLE = 'Your memories, all in one place ✨';

const EMPTY: Partial<Record<Filter, { icon: typeof Heart; title: string; body: string }>> = {
  favorites: { icon: Heart, title: 'No favorites yet', body: 'Tap the heart on any photo to keep it here.' },
  videos: { icon: Film, title: 'No videos yet', body: 'Videos you upload will show up here.' },
  screenshots: { icon: Smartphone, title: 'No screenshots yet', body: 'Files named “Screenshot…” are collected here automatically.' },
  recent: { icon: ImageOff, title: 'Nothing new', body: 'Photos added in the last 30 days appear here.' },
  located: { icon: MapPin, title: 'No photos with a location', body: 'Photos with GPS data, or a place you add, show up here and on the map.' },
};

/** First run: nothing uploaded yet. */
function Welcome() {
  return (
    <div className="anim-rise-in mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center lg:py-24">
      <div className="mb-6 flex size-20 items-center justify-center rounded-[28px] bg-primary-soft text-primary">
        <ImagePlus size={34} strokeWidth={1.7} />
      </div>
      <h2 className="text-[22px] font-extrabold tracking-[-0.02em] text-fg">Add your first photos</h2>
      <p className="mt-2 text-[14.5px] leading-relaxed text-muted">
        Drag photos anywhere on this page, or pick them from your device. They’re encrypted here before upload, so only you can see them.
      </p>
      <Button variant="primary" size="lg" icon={CloudUpload} className="mt-7" onClick={() => pickAndUpload()}>
        Upload photos
      </Button>
      <p className="mt-4 flex items-center gap-1.5 text-[12.5px] text-subtle">
        <Lock size={12} /> End-to-end encrypted · unlimited storage
      </p>
    </div>
  );
}

export default function Photos() {
  const [params, setParams] = useSearchParams();
  const filter = (params.get('filter') as Filter) || 'all';
  const photos = useActivePhotos();
  const loaded = useLibrary((s) => s.loaded);
  const filtered = useMemo(() => applyFilter(photos, filter), [photos, filter]);
  const ids = useMemo(() => filtered.map((p) => p.id), [filtered]);
  const startSelecting = useUi((s) => s.startSelecting);
  const clearSelection = useUi((s) => s.clearSelection);
  const selecting = useUi((s) => s.selecting || s.selection.size > 0);
  const hero = photos.find((p) => !p.isVideo && p.width >= p.height && p.parts.thumb) ?? photos.find((p) => p.parts.thumb);

  const setFilter = (f: Filter) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (f === 'all') n.delete('filter');
        else n.set('filter', f);
        return n;
      },
      { replace: true },
    );

  const empty = EMPTY[filter] ?? { icon: ImageOff, title: `Nothing from ${filterLabel(filter)}`, body: 'Try another filter, or upload something new.' };
  const isNew = loaded && photos.length === 0;

  return (
    <>
      {/* Mobile hero */}
      <section className="relative -mx-4 -mt-[calc(56px+env(safe-area-inset-top))] overflow-hidden sm:-mx-6 lg:hidden">
        {hero ? (
          <div className="absolute inset-0">
            <MediaImage photo={hero} variant="thumb" imgClassName="object-[center_60%]" />
          </div>
        ) : (
          <div className="absolute inset-0 bg-[radial-gradient(120%_90%_at_90%_10%,#c9c0ff_0%,transparent_60%),radial-gradient(90%_80%_at_70%_100%,#ffd6ec_0%,transparent_60%)] dark:opacity-30" />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-bg via-bg/75 to-bg/5" />
        <div className="absolute inset-0 bg-gradient-to-b from-bg via-bg/30 to-transparent" />
        <div className="relative px-4 pb-11 pt-[calc(56px+env(safe-area-inset-top)+20px)] sm:px-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="text-[28px] font-extrabold leading-[1.1] tracking-[-0.035em] text-fg">Photos</h1>
              <p className="mt-1 text-[14px] font-medium text-fg/75">{SUBTITLE}</p>
            </div>
            {!isNew && (
              <div className="mt-1 flex items-center gap-2">
                <LayoutSwitcher compact />
                <Button
                  size="sm"
                  variant={selecting ? 'active' : 'glass'}
                  onClick={selecting ? clearSelection : startSelecting}
                  icon={selecting ? undefined : CheckCircle2}
                  className="h-9"
                >
                  {selecting ? 'Done' : 'Select'}
                </Button>
              </div>
            )}
          </div>
          <Button variant="primary" size="sm" icon={CloudUpload} className="mt-4 h-9 px-4" onClick={() => pickAndUpload()}>
            Upload
          </Button>
        </div>
      </section>
      <div className="relative -mx-4 -mt-6 rounded-t-[26px] bg-bg px-4 pb-1 pt-4 sm:-mx-6 sm:px-6 lg:hidden">
        <ProcessingBanner className="mb-3" />
        {!isNew && <FilterChips value={filter} onChange={setFilter} />}
      </div>

      {/* Desktop header */}
      <div className="hidden pt-3 lg:block">
        <PageHeader title="Photos" subtitle={SUBTITLE} actions={!isNew && <LayoutSwitcher />} className="items-start" />
        <ProcessingBanner className="mt-5" />
        {!isNew && <FilterChips value={filter} onChange={setFilter} className="mt-5" />}
      </div>

      {filter === 'all' && <MemoriesRail />}

      <div className="mt-1 lg:mt-5">
        {!loaded ? (
          <GallerySkeleton />
        ) : isNew ? (
          <Welcome />
        ) : (
          <PhotoFeed
            photos={filtered}
            groupBy={filter === 'recent' ? 'day' : 'auto'}
            dateField={filter === 'recent' ? 'addedAt' : 'takenAt'}
            empty={
              <EmptyState
                icon={empty.icon}
                title={empty.title}
                description={empty.body}
                action={
                  <Button variant="primary" icon={CloudUpload} onClick={() => pickAndUpload()}>
                    Upload
                  </Button>
                }
              />
            }
          />
        )}
      </div>

      <SelectionBar allIds={ids} />
    </>
  );
}
