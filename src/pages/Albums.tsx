import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BookImage, LogOut, MoreHorizontal, Pencil, Plus, Trash2, Users } from '../components/ui/icons';
import { useLibrary } from '../stores/library';
import { useUi } from '../stores/ui';
import type { Album, Photo } from '../types';
import { formatDate, pluralize } from '../utils/format';
import { PageHeader } from '../components/layout/PageHeader';
import { AlbumCover } from '../components/albums/AlbumCover';
import { PhotoPicker } from '../components/albums/PhotoPicker';
import { Button } from '../components/ui/Button';
import { ConfirmDialog, PromptDialog } from '../components/ui/Dialogs';
import { Menu, type MenuEntry } from '../components/ui/Menu';
import { EmptyState, SectionTitle } from '../components/ui/Primitives';

import { AlbumGridSkeleton, HeaderSkeleton } from '../components/ui/Skeletons';
export default function Albums() {
  const libLoaded = useLibrary((st) => st.loaded);
  const albums = useLibrary((s) => s.albums);
  const loaded = useLibrary((s) => s.loaded);
  const createAlbum = useLibrary((s) => s.createAlbum);
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [params, setParams] = useSearchParams();
  // Opened from the command palette ("New album").
  useEffect(() => {
    if (params.get('new') !== '1') return;
    setCreating(true);
    setParams((p) => { p.delete('new'); return p; }, { replace: true });
  }, [params, setParams]);
  const mine = albums.filter((a) => a.role === 'owner');
  const shared = albums.filter((a) => a.role !== 'owner');

  const grid = (list: Album[]) => (
    <ul className="mt-4 grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-5 xl:grid-cols-4 2xl:grid-cols-5">
      {list.map((a, i) => (
        <li key={a.id} className="anim-rise-in" style={{ animationDelay: `${Math.min(i, 10) * 30}ms` }}>
          <AlbumCard album={a} />
        </li>
      ))}
    </ul>
  );

  if (!libLoaded) return <>
      <HeaderSkeleton />
      <AlbumGridSkeleton className="mt-6 lg:mt-8" />
    </>;

  return (
    <>
      <PageHeader
        className="pt-4 lg:pt-3"
        title="Albums"
        subtitle={pluralize(albums.length, 'album')}
        actions={
          <Button variant="primary" icon={Plus} className="h-9 px-4 text-[13px] lg:h-10 lg:text-sm" onClick={() => setCreating(true)}>
            New album
          </Button>
        }
      />

      {loaded && albums.length === 0 ? (
        <EmptyState
          icon={BookImage}
          title="No albums yet"
          description="Albums keep trips, people and projects together. Invite friends to add their photos too."
          action={
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              Create album
            </Button>
          }
        />
      ) : (
        <div className="mt-6 flex flex-col gap-10 lg:mt-8">
          {mine.length > 0 && (
            <section>
              {shared.length > 0 && <SectionTitle>My albums</SectionTitle>}
              {grid(mine)}
            </section>
          )}
          {shared.length > 0 && (
            <section>
              <SectionTitle className="flex items-center gap-2">
                <Users size={16} className="text-primary" /> Shared with you
              </SectionTitle>
              {grid(shared)}
            </section>
          )}
        </div>
      )}

      <PromptDialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New album"
        label="Name"
        placeholder="Weekend in Lisbon"
        submitLabel="Create"
        secondary={{ label: 'Description (optional)', placeholder: 'What is this album about?' }}
        onSubmit={(title, description) => void createAlbum(title, description || undefined).then((id) => navigate(`/albums/${id}`))}
      />
    </>
  );
}

function AlbumCard({ album }: { album: Album }) {
  const { updateAlbum, deleteAlbum, leaveAlbum } = useLibrary.getState();
  const toast = useUi((s) => s.toast);
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null);
  const isOwner = album.role === 'owner';

  const items: MenuEntry[] = isOwner
    ? [
        { label: 'Rename', icon: Pencil, onSelect: () => setDialog('rename') },
        'separator',
        { label: 'Delete album', icon: Trash2, danger: true, onSelect: () => setDialog('delete') },
      ]
    : [{ label: 'Leave album', icon: LogOut, danger: true, onSelect: () => void leaveAlbum(album.id).then(() => toast(`Left “${album.title}”`)) }];

  return (
    <div className="group relative">
      <Link to={`/albums/${album.id}`} className="block rounded-[20px] outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg">
        <div className="relative aspect-square overflow-hidden rounded-[20px] bg-skeleton shadow-[0_1px_2px_rgb(30_26_80/0.06)]">
          <AlbumCover photo={album.cover} className="size-full transition-transform duration-500 ease-out-soft [@media(hover:hover)]:group-hover:scale-[1.04]" />
          {album.memberCount > 1 && (
            <span className="absolute bottom-2 left-2 flex items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur-md">
              <Users size={11} /> {album.memberCount}
            </span>
          )}
        </div>
        <p className="mt-2.5 truncate text-[15px] font-semibold tracking-[-0.01em] text-fg">{album.title}</p>
        <p className="mt-0.5 truncate text-[13px] text-muted">
          {pluralize(album.itemCount, 'item')} · {isOwner ? formatDate(album.createdAt) : album.ownerName}
        </p>
      </Link>

      <div className="absolute right-2 top-2 opacity-100 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-within:opacity-100">
        <Menu
          width={210}
          title={album.title}
          items={items}
          trigger={(p) => (
            <button type="button" aria-label={`Actions for ${album.title}`} className="glass glass-dark size-8" {...p}>
              <MoreHorizontal size={16} strokeWidth={2.2} />
            </button>
          )}
        />
      </div>

      <AlbumDialogs
        album={album}
        albumPhotos={[]}
        dialog={dialog}
        onClose={() => setDialog(null)}
        onRename={(title, description) => void updateAlbum(album.id, { title, description: description || undefined })}
        onCover={() => {}}
        onDelete={() => void deleteAlbum(album.id).then(() => toast(`Deleted “${album.title}”. Photos are still in your library.`))}
      />
    </div>
  );
}

export function AlbumDialogs({
  album,
  albumPhotos,
  dialog,
  onClose,
  onRename,
  onCover,
  onDelete,
}: {
  album: Album;
  albumPhotos: Photo[];
  dialog: 'rename' | 'cover' | 'delete' | null;
  onClose: () => void;
  onRename: (title: string, description: string) => void;
  onCover: (id: string) => void;
  onDelete: () => void;
}) {
  return (
    <>
      <PromptDialog
        open={dialog === 'rename'}
        onClose={onClose}
        title="Edit album"
        label="Name"
        initialValue={album.title}
        submitLabel="Save"
        secondary={{ label: 'Description', initialValue: album.description ?? '', placeholder: 'Optional' }}
        onSubmit={onRename}
      />
      <PhotoPicker open={dialog === 'cover'} onClose={onClose} photos={albumPhotos} title="Change cover" single submitLabel="Set as cover" onSubmit={([id]) => id && onCover(id)} />
      <ConfirmDialog
        open={dialog === 'delete'}
        onClose={onClose}
        onConfirm={onDelete}
        title={`Delete “${album.title}”?`}
        description={album.memberCount > 1 ? 'The album is removed for every member. Everyone keeps the photos in their own library.' : 'The album will be removed. The photos in it stay in your library.'}
        confirmLabel="Delete album"
        danger
      />
    </>
  );
}
