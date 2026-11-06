import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, CloudUpload, FileUp, FolderPlus, FolderUp, Image, Lock, Video, type LucideIcon } from 'lucide-react';
import { useUi } from '../../stores/ui';
import { useLibrary } from '../../stores/library';
import { useUploads } from '../../stores/uploads';
import { entriesFromDrop } from '../../utils/pick';
import { cn } from '../../utils/format';
import { pickAndUpload, pickFolderAndUpload } from '../../utils/pick';
import { Sheet } from '../ui/Sheet';
import { PromptDialog } from '../ui/Dialogs';
import { useMediaQuery } from '../../hooks/useMediaQuery';

const OPTIONS: { key: string; label: string; hint: string; icon: LucideIcon; tint: string }[] = [
  { key: 'photos', label: 'Upload photos', hint: 'JPEG, HEIC, PNG, RAW', icon: Image, tint: 'bg-[#ebe8fe] text-[#4938f5] dark:bg-[#8275ff]/20 dark:text-[#b3aaff]' },
  { key: 'videos', label: 'Upload videos', hint: 'MP4, MOV — large files resume', icon: Video, tint: 'bg-[#ffe9ef] text-[#e8466b] dark:bg-[#e8466b]/20 dark:text-[#ff8aa5]' },
  { key: 'files', label: 'Upload files', hint: 'Documents and anything else', icon: FileUp, tint: 'bg-[#e4f6ee] text-[#16a06b] dark:bg-[#16a06b]/20 dark:text-[#5ad6a2]' },
  { key: 'folder', label: 'Upload folder', hint: 'Everything inside, subfolders included', icon: FolderUp, tint: 'bg-[#e8f0ff] text-[#3b6fe0] dark:bg-[#3b6fe0]/20 dark:text-[#8db0ff]' },
  { key: 'album', label: 'Create album', hint: 'Group photos into a collection', icon: FolderPlus, tint: 'bg-[#fff2df] text-[#d9822b] dark:bg-[#d9822b]/20 dark:text-[#f5b56b]' },
];

export function AddSheet() {
  const open = useUi((s) => s.addSheetOpen);
  const setOpen = useUi((s) => s.setAddSheetOpen);
  const enqueue = useUploads((s) => s.enqueue);
  const createAlbum = useLibrary((s) => s.createAlbum);
  const navigate = useNavigate();
  const [albumOpen, setAlbumOpen] = useState(false);
  const [over, setOver] = useState(false);
  const wide = useMediaQuery('(min-width: 640px)');

  const choose = (key: string) => {
    setOpen(false);
    if (key === 'photos') pickAndUpload('image/*');
    else if (key === 'videos') pickAndUpload('video/*');
    else if (key === 'files') pickAndUpload('');
    else if (key === 'folder') pickFolderAndUpload();
    else setAlbumOpen(true);
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Add to Moments"
        description={
          <span className="inline-flex items-center gap-1.5">
            <Lock size={13} aria-hidden /> Encrypted on this device before upload.
          </span>
        }
        size="sm"
      >
        {wide && (
          <button
            type="button"
            onClick={() => choose('photos')}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setOver(false);
              const files = [...e.dataTransfer.files];
              const items = e.dataTransfer.items;
              setOpen(false);
              void entriesFromDrop(items).then(({ entries, hadFolder }) => {
                if (hadFolder) void useUploads.getState().enqueueFolder(entries);
                else if (files.length) enqueue(files);
              });
            }}
            className={cn(
              'mb-4 flex w-full flex-col items-center rounded-[20px] px-6 py-7 text-center transition-colors',
              over ? 'bg-primary-soft shadow-[inset_0_0_0_1.5px_var(--primary)]' : 'bg-surface-2 shadow-[inset_0_0_0_1px_var(--border)] hover:bg-primary-soft/60',
            )}
          >
            <span className="glass glass-primary size-12">
              <CloudUpload size={22} />
            </span>
            <span className="mt-3 text-[15px] font-semibold text-fg">Drop photos, videos or folders here</span>
            <span className="mt-0.5 text-[13px] text-muted">
              or <span className="font-semibold text-primary">browse your device</span>
            </span>
          </button>
        )}

        <ul className="-mx-2 flex flex-col">
          {OPTIONS.map((o) => (
            <li key={o.key}>
              <button
                type="button"
                onClick={() => choose(o.key)}
                className="flex w-full items-center gap-3.5 rounded-2xl px-2 py-2.5 text-left transition-colors hover:bg-fg/[0.04] active:bg-fg/[0.06]"
              >
                <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-[14px]', o.tint)}>
                  <o.icon size={21} strokeWidth={2} aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-fg">{o.label}</span>
                  <span className="block text-[12.5px] text-muted">{o.hint}</span>
                </span>
                <ChevronRight size={18} className="text-subtle" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </Sheet>

      <PromptDialog
        open={albumOpen}
        onClose={() => setAlbumOpen(false)}
        title="New album"
        label="Name"
        placeholder="Summer in Lisbon"
        submitLabel="Create"
        secondary={{ label: 'Description (optional)', placeholder: 'What is this album about?' }}
        onSubmit={(title, description) => {
          const id = createAlbum(title, description || undefined);
          navigate(`/albums/${id}`);
        }}
      />
    </>
  );
}
