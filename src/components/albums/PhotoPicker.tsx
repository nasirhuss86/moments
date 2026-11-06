import { useEffect, useState } from 'react';
import type { Photo } from '../../types';
import { cn, pluralize } from '../../utils/format';
import { MediaImage } from '../ui/MediaImage';
import { Button } from '../ui/Button';
import { SelectCheck } from '../ui/Primitives';
import { Sheet } from '../ui/Sheet';

/** Grid picker used for "Add photos" and "Change cover". */
export function PhotoPicker({
  open,
  onClose,
  photos,
  title,
  single,
  submitLabel,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  photos: Photo[];
  title: string;
  single?: boolean;
  submitLabel: string;
  onSubmit: (ids: string[]) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => {
    if (open) setPicked([]);
  }, [open]);

  const toggle = (id: string) =>
    setPicked((p) => (single ? [id] : p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      description={single ? 'Choose one photo' : picked.length ? `${pluralize(picked.length, 'photo')} selected` : 'Tap photos to select them'}
      size="lg"
      footer={
        <>
          <Button size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="lg"
            disabled={!picked.length}
            className="w-full sm:h-10 sm:w-auto sm:text-sm"
            onClick={() => {
              onSubmit(picked);
              onClose();
            }}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      {photos.length === 0 ? (
        <p className="py-10 text-center text-[14px] text-muted">No photos available.</p>
      ) : (
        <div className="grid grid-cols-3 gap-1 sm:grid-cols-5 sm:gap-1.5">
          {photos.map((p) => {
            const on = picked.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                aria-label={p.title}
                onClick={() => toggle(p.id)}
                className={cn('relative aspect-square overflow-hidden rounded-[10px] transition-colors', on ? 'bg-primary-soft' : 'bg-skeleton')}
              >
                <div className={cn('size-full transition-transform duration-200', on && 'scale-[0.88] overflow-hidden rounded-lg')}>
                  <MediaImage photo={p} variant="thumb" />
                </div>
                <SelectCheck checked={on} onDark className={cn('absolute left-1.5 top-1.5', !on && 'opacity-80')} />
              </button>
            );
          })}
        </div>
      )}
    </Sheet>
  );
}
