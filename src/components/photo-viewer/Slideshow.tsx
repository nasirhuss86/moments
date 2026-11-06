import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import { useUi } from '../../stores/ui';
import { useScrollLock } from '../../hooks/usePresence';
import { displayVariant, mediaUrl, useMediaUrl } from '../../services/media';
import type { Photo } from '../../types';
import { cn, formatDate } from '../../utils/format';
import { IconButton } from '../ui/Button';

const INTERVAL_MS = 4500;

function Frame({ photo, visible }: { photo: Photo; visible: boolean }) {
  const { url } = useMediaUrl(photo, 'preview');
  return (
    <div className={cn('absolute inset-0 transition-opacity duration-1000 ease-in-out', visible ? 'opacity-100' : 'opacity-0')} aria-hidden={!visible}>
      {url && (
        <img
          src={url}
          alt={visible ? photo.title : ''}
          className={cn('absolute inset-0 size-full object-contain', visible && 'motion-safe:animate-[kenburns_6s_ease-out_both]')}
        />
      )}
    </div>
  );
}

/** Full-screen slideshow with crossfades, used by memories, albums, shares and the viewer. */
export function Slideshow() {
  const show = useUi((s) => s.slideshow);
  if (!show) return null;
  return createPortal(<Player photos={show.photos} start={show.start} title={show.title} />, document.body);
}

function Player({ photos, start, title }: { photos: Photo[]; start: number; title?: string }) {
  const stop = useUi((s) => s.stopSlideshow);
  const [index, setIndex] = useState(Math.min(start, photos.length - 1));
  const [playing, setPlaying] = useState(true);
  const [chrome, setChrome] = useState(true);
  useScrollLock(true);

  const go = useCallback((d: number) => setIndex((i) => (i + d + photos.length) % photos.length), [photos.length]);

  useEffect(() => {
    if (!playing || photos.length < 2) return;
    const t = window.setTimeout(() => go(1), INTERVAL_MS);
    return () => window.clearTimeout(t);
  }, [playing, index, go, photos.length]);

  // Preload the next slide so the crossfade never waits.
  useEffect(() => {
    const next = photos[(index + 1) % photos.length];
    const v = next && displayVariant(next, 'preview');
    if (next && v) void mediaUrl(next, v).catch(() => {});
  }, [index, photos]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stop();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === ' ') setPlaying((p) => !p);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [go, stop]);

  useEffect(() => {
    if (!chrome) return;
    const t = window.setTimeout(() => setChrome(false), 2600);
    return () => window.clearTimeout(t);
  }, [chrome, index]);

  const current = photos[index];
  // Only the previous, current and next frames are mounted.
  const near = new Set([index, (index + 1) % photos.length, (index - 1 + photos.length) % photos.length]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title ? `Slideshow: ${title}` : 'Slideshow'}
      className="anim-fade-in fixed inset-0 z-[78] bg-black text-white"
      onMouseMove={() => setChrome(true)}
      onClick={() => setChrome(true)}
    >
      {photos.map((p, i) => (near.has(i) ? <Frame key={p.id} photo={p} visible={i === index} /> : null))}

      <div className={cn('absolute inset-x-0 top-0 flex items-center gap-3 bg-gradient-to-b from-black/60 to-transparent p-4 pt-safe transition-opacity duration-300', chrome ? 'opacity-100' : 'opacity-0')}>
        <IconButton icon={X} label="Close slideshow" variant="dark" onClick={stop} />
        <div className="min-w-0">
          {title && <p className="truncate text-[15px] font-semibold">{title}</p>}
          <p className="truncate text-[12.5px] text-white/65">
            {current.title} · {formatDate(current.takenAt)}
          </p>
        </div>
      </div>

      <div className={cn('absolute inset-x-0 bottom-0 flex flex-col items-center gap-4 bg-gradient-to-t from-black/60 to-transparent px-4 pb-[max(20px,env(safe-area-inset-bottom))] pt-10 transition-opacity duration-300', chrome ? 'opacity-100' : 'opacity-0')}>
        <div className="flex items-center gap-3">
          <IconButton icon={ChevronLeft} label="Previous" variant="dark" size="lg" onClick={() => go(-1)} />
          <IconButton icon={playing ? Pause : Play} label={playing ? 'Pause' : 'Play'} variant="dark" size="xl" onClick={() => setPlaying((p) => !p)} />
          <IconButton icon={ChevronRight} label="Next" variant="dark" size="lg" onClick={() => go(1)} />
        </div>
        <div className="h-1 w-full max-w-md overflow-hidden rounded-full bg-white/15" aria-hidden>
          <div className="h-full rounded-full bg-white/80 transition-[width] duration-500" style={{ width: `${((index + 1) / photos.length) * 100}%` }} />
        </div>
      </div>
    </div>
  );
}
