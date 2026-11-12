import { useEffect, useState } from 'react';
import type { LibraryFile, Photo } from '../../types';
import { cn, formatBytes, pluralize } from '../../utils/format';
import { MediaImage } from '../ui/MediaImage';
import { Button } from '../ui/Button';
import { SelectCheck } from '../ui/Primitives';
import { Sheet } from '../ui/Sheet';
import { FileBadge } from '../files/fileIcons';

/** Library picker used to add album items and choose album covers. */
export function PhotoPicker({
  open,
  onClose,
  photos,
  files = [],
  title,
  single,
  submitLabel,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  photos: Photo[];
  files?: LibraryFile[];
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
      description={single ? 'Choose one photo' : picked.length ? pluralize(picked.length, 'item') + ' selected' : 'Choose photos, videos, or files'}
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
      {photos.length === 0 && (!files.length || single) ? (
        <p className="py-10 text-center text-[14px] text-muted">No items available.</p>
      ) : (
        <div className="space-y-6">
          {photos.length > 0 && (
            <section>
              {!single && <h3 className="mb-2 text-[13px] font-semibold text-muted">Photos and videos</h3>}
              <div className="grid grid-cols-3 gap-1 sm:grid-cols-5 sm:gap-1.5">
                {photos.map((p) => {
                  const on = picked.includes(p.id);
                  return (
                    <button key={p.id} type="button" aria-pressed={on} aria-label={p.title} onClick={() => toggle(p.id)}
                      className={cn('relative aspect-square overflow-hidden rounded-[10px] transition-colors', on ? 'bg-primary-soft' : 'bg-skeleton')}>
                      <div className={cn('size-full transition-transform duration-200', on && 'scale-[0.88] overflow-hidden rounded-lg')}>
                        <MediaImage photo={p} variant="thumb" />
                      </div>
                      <SelectCheck checked={on} onDark className={cn('absolute left-1.5 top-1.5', !on && 'opacity-80')} />
                    </button>
                  );
                })}
              </div>
            </section>
          )}
          {!single && files.length > 0 && (
            <section>
              <h3 className="mb-2 text-[13px] font-semibold text-muted">Files</h3>
              <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line">
                {files.map((file) => {
                  const on = picked.includes(file.id);
                  return (
                    <button key={file.id} type="button" aria-pressed={on} onClick={() => toggle(file.id)}
                      className={cn('flex w-full min-w-0 items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-fg/[0.04]', on && 'bg-primary-soft')}>
                      <FileBadge kind={file.kind} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-fg">{file.name}</span>
                        <span className="block text-[12px] text-muted">{formatBytes(file.bytes)}</span>
                      </span>
                      <SelectCheck checked={on} className="shrink-0" />
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </Sheet>
  );
}
