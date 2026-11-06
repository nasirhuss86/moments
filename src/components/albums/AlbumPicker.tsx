import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Users } from 'lucide-react';
import { useLibrary } from '../../stores/library';
import { useUi } from '../../stores/ui';
import { pluralize } from '../../utils/format';
import { Sheet } from '../ui/Sheet';
import { PromptDialog } from '../ui/Dialogs';
import { AlbumCover } from './AlbumCover';

/** "Add to album" dialog, driven by `useUi().albumPickerFor`. Lists your albums and shared albums you can add to. */
export function AlbumPicker() {
  const ids = useUi((s) => s.albumPickerFor);
  const close = useUi((s) => s.closeAlbumPicker);
  const clearSelection = useUi((s) => s.clearSelection);
  const toast = useUi((s) => s.toast);
  const allAlbums = useLibrary((s) => s.albums);
  const albums = allAlbums.filter((a) => a.role !== 'viewer');
  const addToAlbum = useLibrary((s) => s.addToAlbum);
  const createAlbum = useLibrary((s) => s.createAlbum);
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState<string[]>([]);

  const done = (albumId: string, title: string, count: number) => {
    clearSelection();
    toast(count ? `Added ${pluralize(count, 'item')} to ${title}` : `Already in ${title}`, { label: 'View', run: () => navigate(`/albums/${albumId}`) });
  };

  return (
    <>
      <Sheet open={Boolean(ids)} onClose={close} title="Add to album" description={ids ? `${pluralize(ids.length, 'item')} selected` : undefined} size="sm">
        <ul className="-mx-2 flex flex-col">
          <li>
            <button
              type="button"
              onClick={() => {
                setPending(ids ?? []);
                close();
                setCreating(true);
              }}
              className="flex w-full items-center gap-3.5 rounded-2xl px-2 py-2 text-left transition-colors hover:bg-fg/[0.04]"
            >
              <span className="flex size-12 items-center justify-center rounded-[14px] bg-primary-soft text-primary">
                <Plus size={22} strokeWidth={2.4} />
              </span>
              <span className="text-[15px] font-semibold text-primary">New album</span>
            </button>
          </li>
          {albums.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                onClick={() => {
                  if (!ids) return;
                  close();
                  void addToAlbum(a.id, ids)
                    .then((n) => done(a.id, a.title, n))
                    .catch((e) => toast((e as Error).message));
                }}
                className="flex w-full items-center gap-3.5 rounded-2xl px-2 py-2 text-left transition-colors hover:bg-fg/[0.04]"
              >
                <AlbumCover photo={a.cover} className="size-12 shrink-0 rounded-[14px]" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-fg">{a.title}</span>
                  <span className="flex items-center gap-1 text-[12.5px] text-muted">
                    {a.memberCount > 1 && <Users size={12} aria-label="Shared" />}
                    {pluralize(a.itemCount, 'item')}
                    {a.role !== 'owner' && ` · ${a.ownerName}`}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>

      <PromptDialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New album"
        label="Name"
        placeholder="Weekend in Lisbon"
        submitLabel="Create"
        onSubmit={(title) => void createAlbum(title, undefined, pending).then((id) => done(id, title, pending.length))}
      />
    </>
  );
}
