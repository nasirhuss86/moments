import { memo, useRef, useState } from 'react';
import { Download, FolderPlus, Heart, MoreHorizontal, Play, Share, Trash2 } from 'lucide-react';
import type { GalleryLayout, Photo } from '../../types';
import { cn, formatDuration } from '../../utils/format';
import { MediaImage } from '../ui/MediaImage';
import { usePhotoActions } from '../../hooks/usePhotoActions';
import { useLibrary } from '../../stores/library';
import { SelectCheck } from '../ui/Primitives';
import { Menu } from '../ui/Menu';

export interface TileProps {
  photo: Photo;
  variant: GalleryLayout;
  width: number;
  height: number;
  x: number;
  y: number;
  radius: number;
  selected: boolean;
  selecting: boolean;
  onOpen: (id: string) => void;
  onToggleSelect: (id: string) => void;
}

const LONG_PRESS_MS = 420;

/**
 * One photo in any gallery layout. Interaction (tap, long-press, select,
 * favorite, actions) is identical everywhere; the variant only changes the
 * crop, chrome and selection styling.
 */
export const PhotoTile = memo(function PhotoTile({
  photo,
  variant,
  width,
  height,
  x,
  y,
  radius,
  selected,
  selecting,
  onOpen,
  onToggleSelect,
}: TileProps) {
  const [loaded, setLoaded] = useState(false);
  const press = useRef<{ x: number; y: number; fired: boolean } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const actions = usePhotoActions();
  const toggleFavorite = useLibrary((s) => s.toggleFavorite);
  const own = photo.access.type === 'own';

  const cancelPress = () => window.clearTimeout(timer.current);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch' || photo.access.type === 'share') return;
    press.current = { x: e.clientX, y: e.clientY, fired: false };
    timer.current = window.setTimeout(() => {
      if (!press.current) return;
      press.current.fired = true;
      navigator.vibrate?.(8);
      onToggleSelect(photo.id);
    }, LONG_PRESS_MS);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) {
      cancelPress();
      press.current = null;
    }
  };
  const onClick = () => {
    if (press.current?.fired) {
      press.current = null;
      return;
    }
    press.current = null;
    if (selecting && photo.access.type !== 'share') onToggleSelect(photo.id);
    else onOpen(photo.id);
  };

  // Variant styling ----------------------------------------------------------
  const insetOnSelect = variant === 'mosaic' ? 0.9 : variant === 'timeline' ? 0.84 : 1;
  const showQuickActions = own && !selecting && (variant === 'mosaic' ? width >= 140 : variant === 'timeline' ? width >= 110 : false);
  const checkPos = variant === 'studio' ? 'right-1.5 bottom-1.5' : variant === 'timeline' ? 'left-1.5 top-1.5' : 'left-2 top-2';


  return (
    <div
      className={cn(
        'group absolute overflow-hidden transition-[background-color] duration-200',
        selected && insetOnSelect < 1 ? 'bg-primary-soft' : !loaded && 'skeleton',
      )}
      style={{ transform: `translate3d(${x}px, ${y}px, 0)`, width, height, borderRadius: radius }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onContextMenu={(e) => press.current && e.preventDefault()}
    >
      <button
        type="button"
        onClick={onClick}
        aria-label={`${photo.title}${photo.isVideo ? ', video' : ''}`}
        aria-pressed={selecting ? selected : undefined}
        className="absolute inset-0 size-full select-none overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary [-webkit-touch-callout:none]"
        style={{ borderRadius: radius }}
      >
        <div
          className="size-full overflow-hidden transition-transform duration-300 ease-out-soft"
          style={{
            transform: selected && insetOnSelect < 1 ? `scale(${insetOnSelect})` : undefined,
            borderRadius: selected && insetOnSelect < 1 ? Math.max(6, radius) : 0,
          }}
        >
          <MediaImage
            photo={photo}
            variant="thumb"
            showProcessing={width >= 110}
            onLoad={() => setLoaded(true)}
            imgClassName={cn(
              'will-change-transform',
              !selecting && variant === 'mosaic' && '[@media(hover:hover)]:group-hover:scale-[1.04]',
              !selecting && variant === 'studio' && '[@media(hover:hover)]:group-hover:scale-[1.02] [@media(hover:hover)]:group-hover:brightness-[1.04]',
            )}
          />
        </div>
      </button>

      {/* Selected veil (Studio keeps the photo full-bleed and tints it instead of insetting) */}
      {variant === 'studio' && selected && <div aria-hidden className="pointer-events-none absolute inset-0 bg-white/25 dark:bg-black/25" />}

      {/* Hover scrim for controls */}
      {variant !== 'studio' && (
        <div
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/35 to-transparent opacity-0 transition-opacity duration-200',
            variant === 'timeline' ? 'h-14' : 'h-20',
            '[@media(hover:hover)]:group-hover:opacity-100',
            selecting && !selected && 'opacity-50',
          )}
        />
      )}

      {/* Selection check (not on public links) */}
      {photo.access.type !== 'share' && <button
        type="button"
        aria-label={selected ? 'Deselect' : 'Select'}
        onClick={(e) => {
          e.stopPropagation();
          onToggleSelect(photo.id);
        }}
        className={cn(
          'absolute rounded-full p-0.5 transition-opacity duration-200',
          checkPos,
          selecting || selected
            ? 'opacity-100'
            : cn('opacity-0 focus-visible:opacity-100', width >= 90 && '[@media(hover:hover)]:group-hover:opacity-100'),
        )}
      >
        <SelectCheck checked={selected} onDark className={variant === 'timeline' ? 'size-5' : undefined} />
      </button>}

      {/* Quick actions on hover */}
      {showQuickActions && (
        <div
          className={cn(
            'absolute flex gap-1 opacity-0 transition-opacity duration-200 focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100',
            variant === 'timeline' ? 'right-1.5 top-1.5' : 'right-2 top-2',
          )}
        >
          <button
            type="button"
            aria-label={photo.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            onClick={(e) => {
              e.stopPropagation();
              toggleFavorite(photo.id);
            }}
            className={cn('glass glass-dark', variant === 'timeline' ? 'size-7' : 'size-8')}
          >
            <Heart size={variant === 'timeline' ? 13 : 15} strokeWidth={2.2} fill={photo.isFavorite ? 'currentColor' : 'none'} />
          </button>
          {variant === 'mosaic' && (
            <Menu
              width={210}
              items={[
                { label: 'Add to album', icon: FolderPlus, onSelect: () => actions.addToAlbum([photo.id]) },
                { label: 'Download', icon: Download, onSelect: () => void actions.download([photo]) },
                { label: 'Share', icon: Share, onSelect: () => actions.share([photo.id]) },
                'separator',
                { label: 'Move to Trash', icon: Trash2, danger: true, onSelect: () => actions.trash([photo.id]) },
              ]}
              trigger={(p) => (
                <button type="button" aria-label="More actions" className="glass glass-dark size-8" {...p}>
                  <MoreHorizontal size={16} strokeWidth={2.2} />
                </button>
              )}
            />
          )}
        </div>
      )}

      {/* Non-interactive badges */}
      {photo.isFavorite && !selected && (
        <Heart
          size={variant === 'mosaic' ? 14 : 12}
          fill="#fff"
          strokeWidth={0}
          className={cn(
            'pointer-events-none absolute drop-shadow-[0_1px_2px_rgb(0_0_0/0.5)]',
            variant === 'mosaic' ? 'bottom-2 left-2' : 'bottom-1.5 left-1.5',
          )}
          aria-label="Favorite"
        />
      )}
      {photo.isVideo && !(variant === 'studio' && (selecting || selected)) && (
        <span
          className={cn(
            'pointer-events-none absolute flex items-center gap-1 font-semibold text-white',
            variant === 'mosaic'
              ? 'bottom-2 right-2 rounded-full bg-black/40 px-1.5 py-0.5 text-[11px] backdrop-blur-md'
              : variant === 'timeline'
                ? 'right-1.5 top-1.5 text-[11px] drop-shadow-[0_1px_2px_rgb(0_0_0/0.6)] group-hover:opacity-0'
                : 'bottom-1.5 right-2 text-[11px] drop-shadow-[0_1px_2px_rgb(0_0_0/0.6)]',
          )}
        >
          <Play size={10} fill="currentColor" strokeWidth={0} />
          {formatDuration(photo.durationSec ?? 0)}
        </span>
      )}
    </div>
  );
});
