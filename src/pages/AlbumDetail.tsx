import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronLeft,
  CloudUpload,
  Download,
  FolderMinus,
  Globe2,
  ImagePlus,
  Link2,
  LogOut,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Trash2,
  UserPlus,
  Users,
} from '../components/ui/icons';
import { get } from '../services/api';
import { keyring } from '../services/keyring';
import { byTakenDesc, openItem, toPhoto, useLibrary, type ItemRow } from '../stores/library';
import { useUi } from '../stores/ui';
import { useSession } from '../stores/session';
import { usePhotoActions } from '../hooks/usePhotoActions';
import type { Access, Photo } from '../types';
import { formatDate, pluralize } from '../utils/format';
import { pickAndUpload } from '../utils/pick';
import { LayoutSwitcher, PageHeader } from '../components/layout/PageHeader';
import { PhotoFeed } from '../components/gallery/PhotoFeed';
import { SelectionBar } from '../components/gallery/SelectionBar';
import { PhotoPicker } from '../components/albums/PhotoPicker';
import { AlbumCover } from '../components/albums/AlbumCover';
import { InviteSheet, MembersSheet, PublishSheet, type Member } from '../components/albums/AlbumSheets';
import { CommentsList, useAlbumComments } from '../components/albums/Comments';
import { Button, IconButton } from '../components/ui/Button';
import { Menu, type MenuEntry } from '../components/ui/Menu';
import { Avatar, EmptyState } from '../components/ui/Primitives';
import { Sheet } from '../components/ui/Sheet';
import { AlbumDialogs } from './Albums';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { GallerySkeleton, PageSkeleton } from '../components/ui/Skeletons';

interface DetailItem extends Pick<ItemRow, 'id' | 'kind' | 'encMeta' | 'size' | 'parts' | 'createdAt'> {
  ownerId: string;
  wrappedItemKey: string;
  addedBy: string;
  addedByName: string;
  addedAt: number;
}

/** Loads one album: members and every photo (decrypted with the album key). */
function useAlbumDetail(id: string) {
  const ownPhotos = useLibrary((s) => s.photos);
  const [state, setState] = useState<{ loading: boolean; error: string | null; members: Member[]; photos: Photo[] }>({ loading: true, error: null, members: [], photos: [] });

  const load = useCallback(async () => {
    try {
      const r = await get<{ members: Member[]; items: DetailItem[] }>(`/albums/${id}`);
      const access: Access = { type: 'album', albumId: id };
      const key = keyring.album(id);
      const photos = (
        await Promise.all(
          r.items
            .filter((i) => i.kind !== 'file')
            .map(async (i) => {
              const meta = await openItem(i, i.wrappedItemKey, key, access);
              return meta ? ({ ...toPhoto({ ...i, createdAt: i.addedAt }, meta, access), ownerId: i.ownerId, addedByName: i.addedByName } as Photo) : null;
            }),
        )
      ).filter((p): p is Photo => Boolean(p));
      setState({ loading: false, error: null, members: r.members, photos });
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: (e as Error).message }));
    }
  }, [id]);

  // Waits for the album key, which arrives with the album list (e.g. after a reload).
  const keyReady = useLibrary((s) => s.albums.some((a) => a.id === id));
  useEffect(() => {
    if (keyReady && keyring.hasAlbum(id)) void load();
  }, [id, load, keyReady]);

  // Your own photos come from the library, so favorites and edits stay in sync.
  const merged = useMemo(() => {
    const mine = new Map(ownPhotos.map((p) => [p.id, p]));
    return state.photos
      .map((p) => {
        const own = mine.get(p.id);
        return own ? { ...own, addedByName: p.addedByName } : p;
      })
      .filter((p) => !p.deletedAt)
      .sort(byTakenDesc);
  }, [state.photos, ownPhotos]);

  return { ...state, photos: merged, reload: load };
}

export default function AlbumDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const album = useLibrary((s) => s.albums.find((a) => a.id === id));
  const loaded = useLibrary((s) => s.loaded);
  const ownPhotos = useLibrary((s) => s.photos);
  const { addToAlbum, removeFromAlbum, updateAlbum, deleteAlbum, leaveAlbum } = useLibrary.getState();
  const me = useSession((s) => s.account);
  const toast = useUi((s) => s.toast);
  const clearSelection = useUi((s) => s.clearSelection);
  const setViewerSource = useUi((s) => s.setViewerSource);
  const setViewerAlbumId = useUi((s) => s.setViewerAlbumId);
  const startSlideshow = useUi((s) => s.startSlideshow);
  const openShare = useUi((s) => s.openShare);
  const actions = usePhotoActions();
  const wide = useMediaQuery('(min-width: 1280px)');
  const [dialog, setDialog] = useState<'rename' | 'cover' | 'delete' | 'add' | 'invite' | 'members' | 'publish' | 'comments' | null>(null);
  const [showComments, setShowComments] = useState(false);

  const detail = useAlbumDetail(id);
  const { comments } = useAlbumComments(id);
  const ids = useMemo(() => detail.photos.map((p) => p.id), [detail.photos]);
  const candidates = useMemo(() => ownPhotos.filter((p) => !p.deletedAt && !ids.includes(p.id)).sort(byTakenDesc), [ownPhotos, ids]);

  useEffect(() => {
    setViewerSource(detail.photos);
    setViewerAlbumId(id);
    return () => {
      setViewerSource([]);
      setViewerAlbumId(null);
    };
  }, [detail.photos, id, setViewerSource, setViewerAlbumId]);

  if (!album) {
    if (!loaded) return <PageSkeleton />;
    return (
      <EmptyState
        icon={FolderMinus}
        title="Album not found"
        description="It may have been deleted, or you were removed from it."
        action={
          <Link to="/albums" className="glass glass-primary h-10 px-[18px] text-sm font-semibold">
            Back to Albums
          </Link>
        }
      />
    );
  }

  const isOwner = album.role === 'owner';
  const canAdd = album.role !== 'viewer';
  const shared = album.memberCount > 1 || !isOwner;
  const stills = detail.photos.filter((p) => !p.isVideo);
  const albumComments = comments.filter((c) => !c.itemId).length;

  const menu: MenuEntry[] = [
    ...(canAdd ? [{ label: 'Upload to album', icon: CloudUpload, onSelect: () => pickAndUpload(undefined, album.id) }] : []),
    ...(stills.length ? [{ label: 'Play slideshow', icon: Play, onSelect: () => startSlideshow(stills, 0, album.title) }] : []),
    ...(detail.photos.length ? [{ label: 'Download all (.zip)', icon: Download, onSelect: () => void actions.download(detail.photos, album.title) }] : []),
    ...(detail.photos.length ? [{ label: 'Select', icon: CheckCircle2, onSelect: () => useUi.getState().startSelecting() }] : []),
    'separator',
    { label: 'Members', icon: Users, onSelect: () => setDialog('members') },
    ...(isOwner
      ? [
          { label: 'Invite people', icon: UserPlus, onSelect: () => setDialog('invite') },
          { label: 'Share link', icon: Link2, onSelect: () => openShare({ type: 'album', albumId: album.id }) },
          ...(me?.canPublish ? [{ label: 'Publish publicly', icon: Globe2, onSelect: () => setDialog('publish') }] : []),
          'separator' as const,
          { label: 'Edit album', icon: Pencil, onSelect: () => setDialog('rename') },
          { label: 'Change cover', icon: ImagePlus, disabled: !detail.photos.length, onSelect: () => setDialog('cover') },
          { label: 'Delete album', icon: Trash2, danger: true, onSelect: () => setDialog('delete') },
        ]
      : [{ label: 'Leave album', icon: LogOut, danger: true, onSelect: () => void leaveAlbum(album.id).then(() => navigate('/albums', { replace: true })) }]),
  ];

  const commentsPanel = <CommentsList albumId={album.id} />;

  return (
    <div className={wide && showComments ? 'grid grid-cols-[minmax(0,1fr)_320px] gap-8' : undefined}>
      <div className="min-w-0">
        <Link to="/albums" className="-ml-1.5 mt-1 inline-flex items-center gap-0.5 rounded-full py-1 pl-1 pr-3 text-[14px] font-semibold text-primary hover:bg-primary-soft lg:mt-2">
          <ChevronLeft size={18} strokeWidth={2.4} /> Albums
        </Link>

        <PageHeader
          className="mt-3"
          leading={<AlbumCover photo={album.cover} className="hidden size-[72px] shrink-0 rounded-[18px] sm:block" />}
          title={album.title}
          subtitle={
            <>
              {pluralize(detail.photos.length, 'item')} · {isOwner ? `Created ${formatDate(album.createdAt)}` : `Shared by ${album.ownerName}`}
              {album.description ? <span className="hidden md:inline"> · {album.description}</span> : null}
            </>
          }
          actions={
            <>
              {canAdd && (
                <>
                  <Button variant="primary" icon={Plus} className="hidden h-10 px-4 sm:inline-flex" onClick={() => setDialog('add')}>
                    Add photos
                  </Button>
                  <IconButton icon={Plus} label="Add photos" variant="primary" size="md" className="sm:hidden" onClick={() => setDialog('add')} />
                </>
              )}
              {isOwner && !shared && (
                <Button icon={UserPlus} className="hidden h-10 px-4 md:inline-flex" onClick={() => setDialog('invite')}>
                  Invite
                </Button>
              )}
              <LayoutSwitcher className="hidden lg:inline-flex" />
              <Menu width={240} title={album.title} items={menu} trigger={(p) => <IconButton icon={MoreHorizontal} label="Album actions" {...p} />} />
            </>
          }
        />

        {shared && (
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => setDialog('members')} className="flex items-center rounded-full py-1 pl-1 pr-3 transition-colors hover:bg-fg/[0.04]" aria-label="Members">
              <span className="flex -space-x-2">
                {detail.members.slice(0, 5).map((m) => (
                  <Avatar key={m.userId} name={m.name} size={30} />
                ))}
              </span>
              <span className="ml-2.5 text-[13px] font-semibold text-fg">{pluralize(detail.members.length, 'member')}</span>
            </button>
            <Button size="sm" icon={MessageCircle} variant={showComments ? 'active' : 'glass'} onClick={() => (wide ? setShowComments((v) => !v) : setDialog('comments'))}>
              Comments{albumComments ? ` · ${albumComments}` : ''}
            </Button>
            {isOwner && (
              <Button size="sm" icon={UserPlus} onClick={() => setDialog('invite')}>
                Invite
              </Button>
            )}
          </div>
        )}

        <div className="mt-6 lg:mt-8">
          {detail.loading ? (
            <GallerySkeleton count={10} />
          ) : (
            <PhotoFeed
              photos={detail.photos}
              groupBy="none"
              empty={
                <EmptyState
                  icon={ImagePlus}
                  title="This album is empty"
                  description={canAdd ? 'Add photos from your library or upload new ones.' : 'Photos added by members will appear here.'}
                  action={
                    canAdd && (
                      <div className="flex flex-wrap justify-center gap-2">
                        <Button variant="primary" icon={Plus} onClick={() => setDialog('add')}>
                          Add photos
                        </Button>
                        <Button icon={CloudUpload} onClick={() => pickAndUpload(undefined, album.id)}>
                          Upload
                        </Button>
                      </div>
                    )
                  }
                />
              }
            />
          )}
        </div>
      </div>

      {wide && showComments && (
        <aside className="sticky top-24 h-fit max-h-[calc(100dvh-140px)] overflow-y-auto rounded-[22px] bg-surface p-5 shadow-[0_0_0_1px_var(--border)]">{commentsPanel}</aside>
      )}

      <SelectionBar
        allIds={ids}
        extra={
          canAdd
            ? [
                {
                  label: 'Remove',
                  icon: FolderMinus,
                  onSelect: (sel) => {
                    void removeFromAlbum(album.id, sel).then(() => {
                      clearSelection();
                      void detail.reload();
                      toast(`Removed ${pluralize(sel.length, 'item')} from ${album.title}`);
                    });
                  },
                },
              ]
            : []
        }
      />

      <PhotoPicker
        open={dialog === 'add'}
        onClose={() => setDialog(null)}
        photos={candidates}
        title={`Add to ${album.title}`}
        submitLabel="Add"
        onSubmit={(sel) => {
          void addToAlbum(album.id, sel).then((n) => {
            toast(`Added ${pluralize(n, 'item')}`);
            void detail.reload();
          });
        }}
      />
      <AlbumDialogs
        album={album}
        albumPhotos={detail.photos}
        dialog={dialog === 'rename' || dialog === 'cover' || dialog === 'delete' ? dialog : null}
        onClose={() => setDialog(null)}
        onRename={(title, description) => void updateAlbum(album.id, { title, description: description || undefined })}
        onCover={(cid) => {
          void updateAlbum(album.id, { coverPhotoId: cid });
          toast('Album cover updated');
        }}
        onDelete={() => {
          void deleteAlbum(album.id);
          navigate('/albums', { replace: true });
          toast(`Deleted “${album.title}”`);
        }}
      />
      <InviteSheet album={album} open={dialog === 'invite'} onClose={() => setDialog(null)} />
      <MembersSheet album={album} members={detail.members} open={dialog === 'members'} onClose={() => setDialog(null)} onChanged={() => void detail.reload()} onInvite={() => setDialog('invite')} />
      <PublishSheet album={album} photos={detail.photos} open={dialog === 'publish'} onClose={() => setDialog(null)} />
      <Sheet open={dialog === 'comments'} onClose={() => setDialog(null)} title="Comments" size="sm">
        {commentsPanel}
      </Sheet>
    </div>
  );
}
