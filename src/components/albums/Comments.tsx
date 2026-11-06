import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { Send, Trash2 } from 'lucide-react';
import { del, get, post } from '../../services/api';
import { keyring } from '../../services/keyring';
import { decryptJson, encryptJson } from '../../services/vault';
import { useSession } from '../../stores/session';
import { useUi } from '../../stores/ui';
import { useLibrary } from '../../stores/library';
import { cn } from '../../utils/format';
import { Avatar } from '../ui/Primitives';

export interface Comment {
  id: string;
  itemId: string | null;
  userId: string;
  userName: string;
  text: string;
  createdAt: number;
}

interface Row {
  id: string;
  itemId: string | null;
  userId: string;
  userName: string;
  encBody: string;
  createdAt: number;
}

/** Comments per album, decrypted with the album key. Shared by the album panel and the viewer. */
const useComments = create<{ byAlbum: Record<string, Comment[]>; load: (albumId: string) => Promise<void> }>()((set) => ({
  byAlbum: {},
  load: async (albumId) => {
    const { comments } = await get<{ comments: Row[] }>(`/albums/${albumId}/comments`);
    const key = keyring.album(albumId);
    const list = (
      await Promise.all(
        comments.map(async (r) => {
          try {
            const { text } = await decryptJson<{ text: string }>(key, r.encBody);
            return { id: r.id, itemId: r.itemId, userId: r.userId, userName: r.userName, text, createdAt: r.createdAt };
          } catch {
            return null;
          }
        }),
      )
    ).filter((c): c is Comment => Boolean(c));
    set((s) => ({ byAlbum: { ...s.byAlbum, [albumId]: list } }));
  },
}));

export function useAlbumComments(albumId: string) {
  const list = useComments((s) => s.byAlbum[albumId]);
  const load = useComments((s) => s.load);
  // The album key becomes available once albums have loaded (e.g. after a page reload).
  const keyReady = useLibrary((s) => s.albums.some((a) => a.id === albumId));
  useEffect(() => {
    if (keyReady && keyring.hasAlbum(albumId)) void load(albumId).catch(() => {});
  }, [albumId, load, keyReady]);
  return { comments: list ?? [], reload: useCallback(() => load(albumId), [albumId, load]) };
}

const timeFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Comment thread for an album (itemId omitted) or one photo in it. */
export function CommentsList({ albumId, itemId, dark, className }: { albumId: string; itemId?: string; dark?: boolean; className?: string }) {
  const { comments, reload } = useAlbumComments(albumId);
  const me = useSession((s) => s.account?.id);
  const toast = useUi((s) => s.toast);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const list = comments.filter((c) => (itemId ? c.itemId === itemId : !c.itemId));

  useEffect(() => {
    // Braces matter: newer browsers return a Promise from scrollIntoView.
    void endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [list.length]);

  const send = async () => {
    const v = text.trim();
    if (!v || busy) return;
    setBusy(true);
    try {
      await post(`/albums/${albumId}/comments`, { itemId: itemId ?? null, encBody: await encryptJson(keyring.album(albumId), { text: v }) });
      setText('');
      await reload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const muted = dark ? 'text-white/55' : 'text-muted';
  return (
    <div className={cn('flex flex-col', className)}>
      <p className={cn('mb-3 text-[13px] font-semibold', muted)}>{itemId ? 'Comments on this photo' : 'Comments'}</p>
      {list.length === 0 ? (
        <p className={cn('mb-4 text-[13.5px]', muted)}>No comments yet. Say something nice.</p>
      ) : (
        <ul className="mb-4 flex flex-col gap-3.5">
          {list.map((c) => (
            <li key={c.id} className="group flex gap-2.5">
              <Avatar name={c.userName} size={30} />
              <div className="min-w-0 flex-1">
                <p className="flex items-baseline gap-2">
                  <span className={cn('text-[13px] font-semibold', dark ? 'text-white' : 'text-fg')}>{c.userName}</span>
                  <span className={cn('text-[11.5px]', muted)}>{timeFmt.format(c.createdAt)}</span>
                </p>
                <p className={cn('whitespace-pre-wrap break-words text-[14px] leading-snug', dark ? 'text-white/90' : 'text-fg')}>{c.text}</p>
              </div>
              {c.userId === me && (
                <button
                  type="button"
                  aria-label="Delete comment"
                  onClick={() => void del(`/albums/${albumId}/comments/${c.id}`).then(reload, () => {})}
                  className={cn('ghost size-7 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100', muted)}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </li>
          ))}
          <div ref={endRef} />
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        className={cn('flex items-center gap-2 rounded-full py-1 pl-4 pr-1', dark ? 'bg-white/[0.08]' : 'search-field')}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Add a comment"
          maxLength={2000}
          aria-label="Add a comment"
          className={cn('h-9 min-w-0 flex-1 bg-transparent text-[14px] outline-none', dark ? 'text-white placeholder:text-white/40' : 'text-fg placeholder:text-subtle')}
        />
        <button type="submit" disabled={!text.trim() || busy} aria-label="Send" className="glass glass-primary size-8 shrink-0 disabled:opacity-40">
          <Send size={14} />
        </button>
      </form>
    </div>
  );
}
