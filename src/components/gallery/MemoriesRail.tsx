import { useMemo } from 'react';
import { Play } from 'lucide-react';
import { useActivePhotos } from '../../hooks/usePhotos';
import { useUi } from '../../stores/ui';
import { computeMemories } from '../../utils/memories';
import { MediaImage } from '../ui/MediaImage';

/** Horizontal rail of memory cards; each plays as a slideshow. */
export function MemoriesRail() {
  const photos = useActivePhotos();
  const memories = useMemo(() => computeMemories(photos), [photos]);
  const start = useUi((s) => s.startSlideshow);
  if (!memories.length) return null;

  return (
    <section aria-label="Memories" className="mb-2 mt-5">
      <h2 className="mb-3 text-[15px] font-bold tracking-[-0.01em] text-fg">Memories</h2>
      <ul className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:-mx-1 sm:px-1">
        {memories.map((m) => (
          <li key={m.id} className="snap-start">
            <button
              type="button"
              onClick={() => start(m.photos.filter((p) => !p.isVideo), 0, m.title)}
              className="group relative block h-[200px] w-[150px] overflow-hidden rounded-[20px] bg-skeleton text-left shadow-[0_6px_20px_-10px_rgb(30_26_80/0.35)] sm:h-[228px] sm:w-[172px]"
            >
              <MediaImage photo={m.cover} variant="thumb" imgClassName="transition-transform duration-700 ease-out-soft group-hover:scale-[1.06]" />
              <span className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
              <span className="glass glass-dark absolute right-2.5 top-2.5 size-8 opacity-0 transition-opacity group-hover:opacity-100">
                <Play size={14} fill="currentColor" />
              </span>
              <span className="absolute inset-x-3 bottom-3">
                <span className="block text-[15px] font-bold leading-tight text-white">{m.title}</span>
                <span className="mt-0.5 block text-[11.5px] font-medium text-white/80">{m.subtitle}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
