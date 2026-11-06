import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { useActivePhotos } from '../../hooks/usePhotos';
import { useGalleryLayout, usePreferences } from '../../stores/preferences';
import type { GalleryLayout, Photo } from '../../types';
import { cn } from '../../utils/format';
import { GALLERY_LAYOUTS, GALLERY_LAYOUT_ORDER } from './layouts/registry';
import { LayoutPreview } from './PhotoFeed';

const RENDER_WIDTH = 1100;

const RATIOS = [0.78, 1.33, 1, 0.66, 1.5, 0.8, 1.25, 0.75, 1.6, 1, 0.7, 1.4, 0.8, 1.33, 0.9, 1.5, 0.75, 1.2];
/** Gradient placeholders so previews still show each layout's shape before anything is uploaded. */
const SAMPLES: Photo[] = RATIOS.map((r, i) => ({
  id: `sample-${i}`,
  title: '',
  fileName: '',
  mimeType: 'image/webp',
  width: Math.round(1000 * Math.min(1, r)),
  height: Math.round(1000 / Math.max(1, r)),
  takenAt: new Date(Date.UTC(2026, 9 - Math.floor(i / 7), 20 - Math.floor(i / 3))).toISOString(),
  addedAt: new Date().toISOString(),
  bytes: 0,
  category: 'other',
  tags: [],
  isFavorite: false,
  parts: { thumb: 1, preview: 0, orig: 1 },
  access: { type: 'own' },
  sample: (230 + i * 23) % 360,
}));
const PAD = 40;

/** Scales a full-size render of the real layout down to the card. */
function PreviewFrame({ layout, height }: { layout: GalleryLayout; height: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const photos = useActivePhotos();
  const sample = useMemo(() => (photos.length >= 9 ? photos.slice(0, 18) : SAMPLES), [photos]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = w / (RENDER_WIDTH + PAD * 2);
  return (
    <div ref={ref} className="relative overflow-hidden rounded-[16px] bg-bg shadow-[inset_0_0_0_1px_var(--border)]" style={{ height }} aria-hidden>
      {w > 0 && (
        <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `scale(${scale})`, padding: PAD }}>
          <LayoutPreview layout={layout} photos={sample} width={RENDER_WIDTH} height={height / scale} />
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-bg to-transparent" />
    </div>
  );
}

export function LayoutPicker() {
  const current = useGalleryLayout();
  const setLayout = usePreferences((s) => s.setGalleryLayout);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const i = GALLERY_LAYOUT_ORDER.indexOf(current);
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = GALLERY_LAYOUT_ORDER[(i + delta + GALLERY_LAYOUT_ORDER.length) % GALLERY_LAYOUT_ORDER.length];
    setLayout(next);
    (e.currentTarget.querySelector(`[data-layout="${next}"]`) as HTMLElement | null)?.focus();
  };

  return (
    <div role="radiogroup" aria-label="Gallery layout" onKeyDown={onKeyDown} className="grid gap-3 sm:grid-cols-3">
      {GALLERY_LAYOUT_ORDER.map((id) => {
        const def = GALLERY_LAYOUTS[id];
        const active = id === current;
        return (
          // A div, not a button: the preview contains real (inert) tiles, and buttons can't nest.
          <div
            key={id}
            role="radio"
            aria-checked={active}
            aria-label={`${def.name}. ${def.description}`}
            data-layout={id}
            tabIndex={active ? 0 : -1}
            onClick={() => setLayout(id)}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                setLayout(id);
              }
            }}
            className={cn(
              'group flex cursor-pointer flex-col rounded-[22px] p-2 text-left outline-none transition-[box-shadow,background-color,transform] duration-200 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface active:scale-[0.985]',
              active
                ? 'bg-primary-soft/60 shadow-[0_0_0_2px_var(--primary),0_10px_28px_-14px_rgb(73_56_245/0.45)]'
                : 'bg-surface shadow-[0_0_0_1px_var(--border)] hover:shadow-[0_0_0_1px_var(--border),0_8px_22px_-12px_rgb(30_26_80/0.22)]',
            )}
          >
            <PreviewFrame layout={id} height={148} />
            <div className="flex items-start gap-3 px-2 pb-2 pt-3">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-[15px] font-bold tracking-[-0.01em] text-fg">
                  <def.icon size={16} className={active ? 'text-primary' : 'text-muted'} aria-hidden />
                  {def.name}
                  {active && <span className="rounded-full bg-primary px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-white">Active</span>}
                </p>
                <p className="mt-1 text-[13px] leading-snug text-muted">{def.description}</p>
              </div>
              <span
                aria-hidden
                className={cn(
                  'mt-0.5 flex size-[22px] shrink-0 items-center justify-center rounded-full transition-colors',
                  active ? 'bg-primary text-white' : 'shadow-[inset_0_0_0_1.5px_var(--subtle)]',
                )}
              >
                {active && <Check size={13} strokeWidth={3.2} />}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
