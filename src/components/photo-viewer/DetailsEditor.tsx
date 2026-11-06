import { useEffect, useState } from 'react';
import { MapPin, Pencil } from 'lucide-react';
import type { Photo } from '../../types';
import { useLibrary } from '../../stores/library';
import { cn } from '../../utils/format';

/** Inline editing of the (encrypted) title and place name of your own photo. */
export function DetailsEditor({ photo, dark }: { photo: Photo; dark?: boolean }) {
  const update = useLibrary((s) => s.updateDetails);
  const [title, setTitle] = useState(photo.title);
  const [place, setPlace] = useState(photo.location ?? '');

  useEffect(() => {
    setTitle(photo.title);
    setPlace(photo.location ?? '');
  }, [photo.id, photo.title, photo.location]);

  const save = (field: 'title' | 'location', value: string) => {
    const v = value.trim();
    if (field === 'title' && (!v || v === photo.title)) return setTitle(photo.title);
    if (field === 'location' && v === (photo.location ?? '')) return;
    void update(photo.id, { [field]: field === 'location' ? v || undefined : v }).catch(() => {});
  };

  const field = cn(
    'w-full rounded-xl bg-transparent px-2.5 py-1.5 outline-none transition-colors',
    dark ? 'hover:bg-white/[0.06] focus:bg-white/[0.08] text-white placeholder:text-white/35' : 'hover:bg-fg/[0.04] focus:bg-surface-2 text-fg placeholder:text-subtle',
  );

  return (
    <div className="-mx-2.5 mb-5 flex flex-col gap-1">
      <label className="relative">
        <span className="sr-only">Title</span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => save('title', title)}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          maxLength={120}
          className={cn(field, 'pr-8 text-[17px] font-bold')}
        />
        <Pencil size={13} className={cn('pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2', dark ? 'text-white/35' : 'text-subtle')} aria-hidden />
      </label>
      <label className="relative flex items-center">
        <span className="sr-only">Place</span>
        <MapPin size={14} className={cn('pointer-events-none absolute left-2.5', dark ? 'text-white/45' : 'text-muted')} aria-hidden />
        <input
          value={place}
          onChange={(e) => setPlace(e.target.value)}
          onBlur={() => save('location', place)}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          placeholder="Add a place"
          maxLength={120}
          className={cn(field, 'pl-8 text-[13.5px] font-medium')}
        />
      </label>
    </div>
  );
}
