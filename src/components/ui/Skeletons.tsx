import type { CSSProperties } from 'react';
import { cn } from '../../utils/format';

/**
 * Loading placeholders shaped like the real content, so pages don't jump when
 * data arrives. All use the shared shimmering `.skeleton` surface.
 */

const Bar = ({ className, style }: { className?: string; style?: CSSProperties }) => <div className={cn('skeleton rounded-full', className)} style={style} />;

/** Title + subtitle, like PageHeader. */
export function HeaderSkeleton({ actions = 1, className }: { actions?: number; className?: string }) {
  return (
    <div className={cn('flex items-end justify-between gap-4 pt-4 lg:pt-3', className)} aria-hidden>
      <div className="flex flex-col gap-2.5">
        <Bar className="h-8 w-44 rounded-xl lg:h-9 lg:w-56" />
        <Bar className="h-3.5 w-64 max-w-[60vw]" />
      </div>
      <div className="flex gap-2">
        {Array.from({ length: actions }, (_, i) => (
          <Bar key={i} className="h-9 w-24 lg:h-10" />
        ))}
      </div>
    </div>
  );
}

// Fixed pseudo-random heights so the placeholder masonry looks natural but never shifts.
const HEIGHTS = [220, 300, 180, 260, 340, 200, 280, 240, 190, 320, 230, 270, 210, 290, 250, 310];

/** Staggered photo-grid placeholder. */
export function GallerySkeleton({ count = 16, className }: { count?: number; className?: string }) {
  return (
    <div className={cn('columns-2 gap-1.5 sm:columns-3 lg:columns-4 lg:gap-2.5 2xl:columns-5', className)} aria-busy="true" aria-label="Loading photos">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton mb-1.5 break-inside-avoid rounded-[12px] lg:mb-2.5" style={{ height: HEIGHTS[i % HEIGHTS.length] * 0.8, animationDelay: `${(i % 6) * 80}ms` }} />
      ))}
    </div>
  );
}

/** Chip row placeholder (filters, tabs). */
export function ChipsSkeleton({ count = 6, className }: { count?: number; className?: string }) {
  return (
    <div className={cn('flex gap-2 overflow-hidden py-1', className)} aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <Bar key={i} className={cn('h-[34px] shrink-0', i === 0 ? 'w-14' : i % 2 ? 'w-24' : 'w-20')} />
      ))}
    </div>
  );
}

/** Album cover cards. */
export function AlbumGridSkeleton({ count = 8, className }: { count?: number; className?: string }) {
  return (
    <ul className={cn('grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-5 xl:grid-cols-4 2xl:grid-cols-5', className)} aria-busy="true" aria-label="Loading albums">
      {Array.from({ length: count }, (_, i) => (
        <li key={i}>
          <div className="skeleton aspect-square rounded-[20px]" style={{ animationDelay: `${(i % 4) * 90}ms` }} />
          <Bar className="mt-3 h-3.5 w-3/4" />
          <Bar className="mt-2 h-3 w-1/2" />
        </li>
      ))}
    </ul>
  );
}

/** Rows with a square leading thumbnail (files, trash, links, users). */
export function ListSkeleton({ rows = 6, thumb = 44, className }: { rows?: number; thumb?: number; className?: string }) {
  return (
    <ul className={cn('flex flex-col', className)} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3.5 px-2 py-2.5">
          <div className="skeleton shrink-0 rounded-[13px]" style={{ width: thumb, height: thumb }} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Bar className="h-3.5" style={{ width: `${45 + ((i * 17) % 35)}%` }} />
            <Bar className="h-3 w-1/3" />
          </div>
          <Bar className="hidden h-3 w-16 sm:block" />
        </li>
      ))}
    </ul>
  );
}

/** Small tiles (folders, collections). */
export function TileGridSkeleton({ count = 6, className }: { count?: number; className?: string }) {
  return (
    <ul className={cn('grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6', className)} aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="skeleton h-[62px] rounded-[18px]" />
      ))}
    </ul>
  );
}

/** Generic page placeholder used while a page's code is loading. */
export function PageSkeleton() {
  return (
    <div className="anim-fade-in">
      <HeaderSkeleton />
      <ChipsSkeleton className="mt-5" />
      <GallerySkeleton className="mt-6" count={12} />
    </div>
  );
}
