import { useMemo } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import type { Filter } from '../../types';
import { useActivePhotos } from '../../hooks/usePhotos';
import { cn } from '../../utils/format';
import { Menu } from '../ui/Menu';

const PRIMARY: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'recent', label: 'Recent' },
  { value: 'favorites', label: 'Favorites' },
  { value: 'videos', label: 'Videos' },
  { value: 'screenshots', label: 'Screenshots' },
  { value: 'located', label: 'With location' },
];

export function filterLabel(f: Filter) {
  return PRIMARY.find((p) => p.value === f)?.label ?? (f.startsWith('year-') ? f.slice(5) : 'Photos');
}

export function FilterChips({ value, onChange, className }: { value: Filter; onChange: (f: Filter) => void; className?: string }) {
  const photos = useActivePhotos();
  // "More" lists the years that actually have photos.
  const years = useMemo(() => [...new Set(photos.map((p) => new Date(p.takenAt).getFullYear()))].sort((a, b) => b - a), [photos]);
  const yearActive = value.startsWith('year-') ? value.slice(5) : null;

  return (
    <div role="toolbar" aria-label="Filter photos" className={cn('no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-1 sm:-mx-1 sm:px-1', className)}>
      {PRIMARY.map((f) => (
        <button
          key={f.value}
          type="button"
          aria-pressed={value === f.value}
          onClick={() => onChange(f.value)}
          className={cn('glass h-[34px] shrink-0 px-4 text-[13.5px] font-medium', value === f.value && 'glass-active')}
        >
          {f.label}
        </button>
      ))}
      {years.length > 0 && (
        <Menu
          align="start"
          width={180}
          title="By year"
          items={years.map((y) => ({ label: String(y), checked: yearActive === String(y), onSelect: () => onChange(`year-${y}`) }))}
          trigger={(p) => (
            <button type="button" className={cn('glass h-[34px] shrink-0 gap-1 px-3 text-[13.5px] font-medium', yearActive && 'glass-active')} {...p}>
              {!yearActive && <Plus size={14} strokeWidth={2.4} aria-hidden />}
              {yearActive ?? 'More'}
              <ChevronDown size={14} strokeWidth={2.4} aria-hidden />
            </button>
          )}
        />
      )}
    </div>
  );
}
