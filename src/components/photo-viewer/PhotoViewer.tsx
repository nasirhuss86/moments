import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  BookImage,
  Calendar,
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  FileImage,
  FolderPlus,
  Play,
  Loader2,
  CloudCog,
  Heart,
  Info,
  MapPin,
  Maximize,
  Minimize,
  MoreHorizontal,
  Share,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { byTakenDesc, useLibrary } from '../../stores/library';
import { useUi } from '../../stores/ui';
import { usePhotoActions } from '../../hooks/usePhotoActions';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useScrollLock } from '../../hooks/usePresence';
import type { Photo } from '../../types';
import { cn, formatBytes, formatDate, formatDateTime } from '../../utils/format';
import { aspect } from '../../utils/image';
import { loadVariant, mediaUrl, useMediaUrl, displayVariant } from '../../services/media';
import { toDisplayable } from '../../services/convert';
import { useIsProcessing } from '../../stores/processing';
import { CommentsList } from '../albums/Comments';
import { DetailsEditor } from './DetailsEditor';
import { IconButton } from '../ui/Button';
import { Menu } from '../ui/Menu';
import { Sheet } from '../ui/Sheet';
import { CustomVideoPlayer } from '../ui/CustomVideoPlayer';

const MAX_SCALE = 5;
const GAP = 24;

export function PhotoViewer() {
  const [params] = useSearchParams();
  const id = params.get('photo');
  const own = useLibrary((s) => (id ? s.photos.find((p) => p.id === id && !p.deletedAt) : undefined));
  const external = useUi((s) => (id && !own ? s.viewerSource.find((p) => p.id === id) : undefined));
  const photo = own ?? external;
  if (!id || !photo) return null;
  return createPortal(<Viewer photo={photo} />, document.body);
}

interface Size {
  w: number;
  h: number;
}

function fit(photo: Photo, stage: Size, pad: { x: number; y: number }): Size {
  const ar = aspect(photo);
  const maxW = Math.max(1, stage.w - pad.x * 2);
  const maxH = Math.max(1, stage.h - pad.y * 2);
  const w = Math.min(maxW, maxH * ar);
  return { w, h: w / ar };
}

function Viewer({ photo }: { photo: Photo }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [, setParams] = useSearchParams();
  const allPhotos = useLibrary((s) => s.photos);
  const albums = useLibrary((s) => s.albums);
  const viewerSource = useUi((s) => s.viewerSource);
  const viewerAlbumId = useUi((s) => s.viewerAlbumId);
  const isOwn = photo.access.type === 'own' && allPhotos.some((p) => p.id === photo.id);
  const canDownload = photo.access.type !== 'share' || photo.access.allowDownload;
  const toggleFavorite = useLibrary((s) => s.toggleFavorite);
  const viewerList = useUi((s) => s.viewerList);
  const actions = usePhotoActions();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const finePointer = useMediaQuery('(hover: hover) and (pointer: fine)');

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Size>({ w: window.innerWidth, h: window.innerHeight });
  const [infoOpen, setInfoOpen] = useState(() => desktop && localStorageGet('moments-viewer-info') === '1');
  const [chrome, setChrome] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);

  // zoom/pan
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  // swipe track
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const [animating, setAnimating] = useState(false);

  useScrollLock(true);

  const list = useMemo(() => {
    const byId = new Map([...viewerSource, ...allPhotos].map((p) => [p.id, p]));
    const fromList = viewerList.map((i) => byId.get(i)).filter((p): p is Photo => Boolean(p && !p.deletedAt));
    if (fromList.some((p) => p.id === photo.id)) return fromList;
    return allPhotos.filter((p) => !p.deletedAt).sort(byTakenDesc);
  }, [allPhotos, viewerSource, viewerList, photo.id]);

  const index = list.findIndex((p) => p.id === photo.id);
  const prev = index > 0 ? list[index - 1] : undefined;
  const next = index >= 0 && index < list.length - 1 ? list[index + 1] : undefined;

  const pad = desktop ? { x: 88, y: 76 } : { x: 0, y: 0 };
  const size = fit(photo, stage, pad);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setStage({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset zoom when the photo changes.
  useEffect(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, [photo.id]);

  // Preload neighbours.
  useEffect(() => {
    [prev, next].forEach((p) => {
      const v = p && !p.isVideo ? displayVariant(p, 'preview') : null;
      if (p && v) void mediaUrl(p, v).catch(() => {});
    });
  }, [prev, next, stage.w]);

  const close = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    if ((location.state as { viewer?: boolean } | null)?.viewer) navigate(-1);
    else
      setParams(
        (p) => {
          const n = new URLSearchParams(p);
          n.delete('photo');
          return n;
        },
        { replace: true },
      );
  }, [location.state, navigate, setParams]);

  const goTo = useCallback(
    (p: Photo | undefined) => {
      if (!p) return;
      setParams(
        (cur) => {
          const n = new URLSearchParams(cur);
          n.set('photo', p.id);
          return n;
        },
        { replace: true, state: location.state },
      );
    },
    [setParams, location.state],
  );

  const slideTo = useCallback(
    (dir: -1 | 1) => {
      const target = dir === 1 ? next : prev;
      if (!target) {
        setAnimating(true);
        setDrag({ x: 0, y: 0 });
        window.setTimeout(() => setAnimating(false), 260);
        return;
      }
      setAnimating(true);
      setDrag({ x: -dir * (stage.w + GAP), y: 0 });
      window.setTimeout(() => {
        setAnimating(false);
        setDrag({ x: 0, y: 0 });
        goTo(target);
      }, 260);
    },
    [next, prev, stage.w, goTo],
  );

  // ---- Zoom helpers --------------------------------------------------------
  const clampPan = useCallback(
    (p: { x: number; y: number }, s: number) => {
      const mx = Math.max(0, (size.w * s - stage.w) / 2 + 40);
      const my = Math.max(0, (size.h * s - stage.h) / 2 + 40);
      return { x: Math.min(mx, Math.max(-mx, p.x)), y: Math.min(my, Math.max(-my, p.y)) };
    },
    [size.w, size.h, stage.w, stage.h],
  );

  const zoomAt = useCallback(
    (nextScale: number, cx?: number, cy?: number) => {
      const s2 = Math.min(MAX_SCALE, Math.max(1, nextScale));
      if (s2 === 1) {
        setScale(1);
        setPan({ x: 0, y: 0 });
        return;
      }
      const rect = stageRef.current?.getBoundingClientRect();
      const px = cx !== undefined && rect ? cx - rect.left - rect.width / 2 : 0;
      const py = cy !== undefined && rect ? cy - rect.top - rect.height / 2 : 0;
      setPan((p) => clampPan({ x: px - (px - p.x) * (s2 / scale), y: py - (py - p.y) * (s2 / scale) }, s2));
      setScale(s2);
    },
    [scale, clampPan],
  );

  // ---- Keyboard ------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]:not([data-viewer])') || (e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'ArrowRight') goTo(next);
      else if (e.key === 'ArrowLeft') goTo(prev);
      else if (e.key === 'Escape') {
        if (scale > 1) zoomAt(1);
        else close();
      } else if (e.key === '+' || e.key === '=') zoomAt(scale * 1.5);
      else if (e.key === '-') zoomAt(scale / 1.5);
      else if (e.key.toLowerCase() === 'i') setInfoOpen((o) => !o);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goTo, next, prev, close, scale, zoomAt]);

  useEffect(() => {
    const on = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  useEffect(() => {
    if (desktop) localStorageSet('moments-viewer-info', infoOpen ? '1' : '0');
  }, [infoOpen, desktop]);

  // ---- Gestures ------------------------------------------------------------
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    mode: 'none' | 'swipe' | 'pan' | 'pinch';
    startX: number;
    startY: number;
    startT: number;
    startPan: { x: number; y: number };
    startScale: number;
    startDist: number;
    moved: boolean;
    axis?: 'x' | 'y';
  } | null>(null);
  const lastTap = useRef(0);
  const tapTimer = useRef<number | undefined>(undefined);

  const dist = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const mid = () => {
    const [a, b] = [...pointers.current.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, a, video')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && !photo.isVideo) {
      gesture.current = {
        mode: 'pinch',
        startX: mid().x,
        startY: mid().y,
        startT: Date.now(),
        startPan: pan,
        startScale: scale,
        startDist: dist(),
        moved: true,
      };
      setDrag({ x: 0, y: 0 });
      return;
    }
    gesture.current = {
      mode: scale > 1 ? 'pan' : 'swipe',
      startX: e.clientX,
      startY: e.clientY,
      startT: Date.now(),
      startPan: pan,
      startScale: scale,
      startDist: 0,
      moved: false,
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;

    if (g.mode === 'pinch' && pointers.current.size === 2) {
      const s = Math.min(MAX_SCALE, Math.max(1, (g.startScale * dist()) / g.startDist));
      const m = mid();
      setScale(s);
      setPan(clampPan({ x: g.startPan.x + (m.x - g.startX), y: g.startPan.y + (m.y - g.startY) }, s));
      return;
    }
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (!g.moved && Math.hypot(dx, dy) > 6) {
      g.moved = true;
      g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    }
    if (!g.moved) return;
    if (g.mode === 'pan') setPan(clampPan({ x: g.startPan.x + dx, y: g.startPan.y + dy }, scale));
    else if (g.mode === 'swipe' && e.pointerType !== 'mouse') {
      if (g.axis === 'x') setDrag({ x: dx * (!(dx > 0 ? prev : next) ? 0.35 : 1), y: 0 });
      else setDrag({ x: 0, y: Math.max(0, dy) });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g) return;
    if (g.mode === 'pinch') {
      if (pointers.current.size === 0) {
        gesture.current = null;
        if (scale < 1.05) zoomAt(1);
      }
      return;
    }
    gesture.current = null;
    const dt = Date.now() - g.startT;

    if (!g.moved) {
      // Tap / double-tap
      const now = Date.now();
      if (now - lastTap.current < 280) {
        window.clearTimeout(tapTimer.current);
        lastTap.current = 0;
        if (!photo.isVideo) zoomAt(scale > 1 ? 1 : 2.5, e.clientX, e.clientY);
      } else {
        lastTap.current = now;
        if (!finePointer) tapTimer.current = window.setTimeout(() => setChrome((c) => !c), 280);
      }
      return;
    }

    if (g.mode === 'swipe' && e.pointerType !== 'mouse') {
      const dx = e.clientX - g.startX;
      const dy = e.clientY - g.startY;
      const v = Math.abs(dx) / Math.max(1, dt);
      if (g.axis === 'x' && (Math.abs(dx) > stage.w * 0.22 || v > 0.5)) slideTo(dx < 0 ? 1 : -1);
      else if (g.axis === 'y' && (dy > 120 || dy / Math.max(1, dt) > 0.6)) close();
      else {
        setAnimating(true);
        setDrag({ x: 0, y: 0 });
        window.setTimeout(() => setAnimating(false), 260);
      }
    }
  };

  const onWheel = (e: React.WheelEvent) => {
    if (photo.isVideo) return;
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022));
    zoomAt(scale * factor, e.clientX, e.clientY);
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.();
  };

  const trash = () => {
    const target = next ?? prev;
    actions.trash([photo.id]);
    if (target) goTo(target);
    else close();
  };

  const album = viewerAlbumId ? albums.find((a) => a.id === viewerAlbumId) : undefined;
  const dismissProgress = Math.min(1, drag.y / 300);
  const showChrome = chrome && scale === 1 ? true : chrome && desktop;

  const moreItems = [
    ...(isOwn ? [{ label: 'Add to album', icon: FolderPlus, onSelect: () => actions.addToAlbum([photo.id]) }] : []),
    ...(canDownload ? [{ label: 'Download original', icon: Download, onSelect: () => void actions.download([photo]) }] : []),
    { label: 'Slideshow', icon: Play, onSelect: () => useUi.getState().startSlideshow(list.filter((p) => !p.isVideo), Math.max(0, list.filter((p) => !p.isVideo).indexOf(photo))) },
    ...(isOwn ? ['separator' as const, { label: 'Move to Trash', icon: Trash2, danger: true, onSelect: trash }] : []),
  ];

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={photo.title}
      data-viewer
      className="anim-fade-in fixed inset-0 z-[70] flex select-none bg-[#0a0a0f] text-white"
      style={{ backgroundColor: `rgb(10 10 15 / ${1 - dismissProgress * 0.85})` }}
    >
      {/* Stage */}
      <div
        ref={stageRef}
        className="relative min-w-0 flex-1 touch-none overflow-hidden"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        style={{ cursor: scale > 1 ? (gesture.current?.mode === 'pan' ? 'grabbing' : 'grab') : 'default' }}
      >
        <div
          className="absolute inset-0"
          style={{
            transform: `translate3d(${drag.x}px, ${drag.y}px, 0) scale(${1 - dismissProgress * 0.25})`,
            transition: animating ? 'transform 260ms cubic-bezier(0.2, 0.8, 0.2, 1)' : 'none',
          }}
        >
          {prev && <Slide photo={prev} stage={stage} pad={pad} offset={-(stage.w + GAP)} />}
          <Slide photo={photo} stage={stage} pad={pad} offset={0} scale={scale} pan={pan} active />
          {next && <Slide photo={next} stage={stage} pad={pad} offset={stage.w + GAP} />}
        </div>

        {/* Top bar */}
        <div
          className={cn(
            'pt-safe absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/55 via-black/20 to-transparent transition-opacity duration-200',
            showChrome && dismissProgress === 0 ? 'opacity-100' : 'pointer-events-none opacity-0',
          )}
        >
          <div className="flex h-16 items-center gap-3 px-3 lg:h-[76px] lg:px-5">
            <IconButton icon={desktop ? X : ChevronLeft} label="Close viewer" variant="dark" size="md" onClick={close} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold leading-tight">{photo.title}{list.length > 1 && index >= 0 && <span className="ml-2 text-[12px] font-normal text-white/50 tabular-nums">({index + 1} of {list.length})</span>}</p>
              <p className="truncate text-[12.5px] text-white/65">
                {formatDate(photo.takenAt)}
                {photo.location ? ` · ${photo.location}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {desktop && (
                <>
                  {isOwn && <IconButton
                    icon={Heart}
                    label={photo.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                    variant="dark"
                    fill={photo.isFavorite}
                    iconClassName={photo.isFavorite ? 'text-[#ff5b7a]' : undefined}
                    onClick={() => toggleFavorite(photo.id)}
                  />}
                  {isOwn && <IconButton icon={Share} label="Share" variant="dark" onClick={() => actions.share([photo.id])} />}
                  {canDownload && <IconButton icon={Download} label="Download original" variant="dark" onClick={() => void actions.download([photo])} />}
                  <IconButton
                    icon={fullscreen ? Minimize : Maximize}
                    label={fullscreen ? 'Exit full screen' : 'Full screen'}
                    variant="dark"
                    onClick={toggleFullscreen}
                  />
                  <IconButton
                    icon={Info}
                    label="Details"
                    variant="dark"
                    className={cn(infoOpen && 'is-on')}
                    aria-pressed={infoOpen}
                    onClick={() => setInfoOpen((o) => !o)}
                  />
                </>
              )}
              <Menu
                items={moreItems}
                width={220}
                trigger={(p) => <IconButton icon={MoreHorizontal} label="More options" variant="dark" {...p} />}
              />
            </div>
          </div>
        </div>

        {/* Prev / next (pointer devices) */}
        {finePointer && showChrome && (
          <>
            {prev && (
              <IconButton
                icon={ChevronLeft}
                label="Previous photo"
                variant="dark"
                size="lg"
                className="anim-fade-in absolute left-5 top-1/2 z-10 -translate-y-1/2"
                onClick={() => goTo(prev)}
              />
            )}
            {next && (
              <IconButton
                icon={ChevronRight}
                label="Next photo"
                variant="dark"
                size="lg"
                className="anim-fade-in absolute right-5 top-1/2 z-10 -translate-y-1/2"
                onClick={() => goTo(next)}
              />
            )}
          </>
        )}

        {/* Bottom: desktop zoom controls, mobile action bar */}
        {desktop ? (
          showChrome && (
            <div className="absolute inset-x-0 bottom-5 z-10 flex items-center justify-center gap-3">
              {!photo.isVideo && (
                <div className="glass glass-dark h-10 !gap-0 px-1">
                  <button type="button" aria-label="Zoom out" disabled={scale <= 1} onClick={() => zoomAt(scale / 1.5)} className="flex size-8 items-center justify-center rounded-full hover:bg-white/10 disabled:opacity-40">
                    <ZoomOut size={17} />
                  </button>
                  <button type="button" onClick={() => zoomAt(scale > 1 ? 1 : 2)} className="w-14 text-center text-[13px] font-semibold tabular-nums">
                    {Math.round(scale * 100)}%
                  </button>
                  <button type="button" aria-label="Zoom in" disabled={scale >= MAX_SCALE} onClick={() => zoomAt(scale * 1.5)} className="flex size-8 items-center justify-center rounded-full hover:bg-white/10 disabled:opacity-40">
                    <ZoomIn size={17} />
                  </button>
                </div>
              )}
              {!photo.isVideo && list.length > 1 && index >= 0 && (
                <span className="glass glass-dark h-10 px-4 text-[13px] font-semibold tabular-nums">
                  {index + 1} / {list.length}
                </span>
              )}
            </div>
          )
        ) : (
          <div
            className={cn(
              'absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/60 to-transparent pb-[max(14px,env(safe-area-inset-bottom))] pt-10 transition-opacity duration-200',
              showChrome && dismissProgress === 0 ? 'opacity-100' : 'pointer-events-none opacity-0',
            )}
          >
            <div className="mx-auto flex max-w-md items-center justify-around px-6">
              {isOwn && <IconButton icon={Share} label="Share" variant="dark" size="lg" onClick={() => actions.share([photo.id])} />}
              {isOwn && <IconButton
                icon={Heart}
                label={photo.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                variant="dark"
                size="lg"
                fill={photo.isFavorite}
                iconClassName={photo.isFavorite ? 'text-[#ff5b7a]' : undefined}
                onClick={() => toggleFavorite(photo.id)}
              />}
              {!isOwn && canDownload && <IconButton icon={Download} label="Download original" variant="dark" size="lg" onClick={() => void actions.download([photo])} />}
              <IconButton icon={Info} label="Details" variant="dark" size="lg" onClick={() => setInfoOpen(true)} />
              {isOwn && <IconButton icon={Trash2} label="Move to Trash" variant="dark" size="lg" onClick={trash} />}
            </div>
          </div>
        )}
      </div>

      {/* Details */}
      {desktop ? (
        infoOpen && (
          <aside className="anim-fade-in w-[340px] shrink-0 overflow-y-auto border-l border-white/[0.07] bg-[#13131a] px-6 py-6" aria-label="Photo details">
            <div className="flex items-center justify-between">
              <h2 className="text-[17px] font-bold">Details</h2>
              <IconButton icon={X} label="Close details" variant="dark" size="sm" onClick={() => setInfoOpen(false)} />
            </div>
            <Details photo={photo} album={album} editable={isOwn} dark />
          </aside>
        )
      ) : (
        <Sheet open={infoOpen} onClose={() => setInfoOpen(false)} title={photo.title} size="sm">
          <Details photo={photo} album={album} editable={isOwn} />
        </Sheet>
      )}
    </div>
  );
}

const BROWSER_IMAGE = /^image\/(jpeg|png|webp|gif|avif|bmp|svg\+xml)$/;

function Slide({
  photo,
  stage,
  pad,
  offset,
  scale = 1,
  pan = { x: 0, y: 0 },
  active,
}: {
  photo: Photo;
  stage: Size;
  pad: { x: number; y: number };
  offset: number;
  scale?: number;
  pan?: { x: number; y: number };
  active?: boolean;
}) {
  const size = fit(photo, stage, pad);
  const processing = useIsProcessing(photo.id);
  const thumb = useMediaUrl(photo, 'thumb');
  const preview = useMediaUrl(photo.isVideo ? null : photo, 'preview');
  // Zoomed in on a photo the browser can show: load the full-resolution original.
  const wantOrig = active && !photo.isVideo && scale > 1.6 && BROWSER_IMAGE.test(photo.mimeType);
  const orig = useMediaUrl(wantOrig || (active && photo.isVideo) ? photo : null, 'orig');
  const [hiLoaded, setHiLoaded] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const hi = orig.url ?? preview.url;

  useEffect(() => {
    setHiLoaded(false);
    setVideoFailed(false);
  }, [photo.id, hi]);

  const style: React.CSSProperties = {
    width: size.w,
    height: size.h,
    left: (stage.w - size.w) / 2 + offset,
    top: (stage.h - size.h) / 2,
    transform: active ? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})` : undefined,
    transition: active ? 'transform 120ms ease-out' : undefined,
  };

  const status = (text: string, spin = true, progress?: number) => (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
      <span className="glass glass-dark min-h-9 max-w-[90%] flex-wrap justify-center gap-2 px-4 py-2 text-center text-[13px] font-medium">
        {spin ? <Loader2 size={15} className="animate-spin" /> : <CloudCog size={15} />}
        {text}
      </span>
      {progress !== undefined && (
        <div
          role="progressbar"
          aria-label="Video decryption progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          className="h-1.5 w-64 max-w-[80%] overflow-hidden rounded-full bg-white/20"
        >
          <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
    </div>
  );

  if (photo.isVideo) {
    return (
      <div className="absolute" style={style}>
        {thumb.url && !(active && orig.url) && <img src={thumb.url} alt="" draggable={false} className="absolute inset-0 size-full object-contain" />}
        {active && orig.url && (
          <CustomVideoPlayer
            key={photo.id}
            src={orig.url}
            poster={thumb.url ?? undefined}
            title={photo.title}
            autoPlay={active}
            onError={() => setVideoFailed(true)}
            className="relative size-full rounded-sm bg-black object-contain"
          />
        )}
        {active && !orig.url && !orig.error && (() => {
          const progress = orig.progress;
          const percent = progress ? Math.round(progress.fraction * 100) : 0;
          const label = processing
            ? 'Still processing…'
            : progress?.phase === 'downloading'
              ? `Downloading part ${progress.currentPart}/${progress.totalParts} · ${percent}% decrypted`
              : progress
                ? `Decrypting video · ${percent}% (${progress.completedParts}/${progress.totalParts} parts)`
                : 'Decrypting video…';
          return status(label, true, progress?.fraction ?? 0);
        })()}
        {active && orig.error && status('Couldn’t load this video: ' + orig.error, false)}
        {active && videoFailed && status('Your browser can’t play this video. Download the original.', false)}
      </div>
    );
  }

  const noImage = !photo.parts.thumb && !photo.parts.preview;
  return noImage ? (
    <ConvertedSlide photo={photo} style={style} active={active} />
  ) : (
    <div className="absolute will-change-transform" style={style}>
      {thumb.url && <img src={thumb.url} alt="" draggable={false} className="absolute inset-0 size-full object-contain" />}
      {hi && (
        <img
          key={hi}
          src={hi}
          alt={active ? photo.title : ''}
          draggable={false}
          onLoad={() => setHiLoaded(true)}
          className={cn('absolute inset-0 size-full object-contain transition-opacity duration-300', hiLoaded ? 'opacity-100' : 'opacity-0')}
        />
      )}
      {active && !thumb.url && !hi && !noImage && status(processing ? 'Still processing…' : 'Decrypting…')}
    </div>
  );
}

/** Photos stored without a preview (e.g. HEIC/RAW from older uploads) are converted on the fly. */
function ConvertedSlide({ photo, style, active }: { photo: Photo; style: React.CSSProperties; active?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    let made: string | null = null;
    void loadVariant(photo, 'orig')
      .then(async (blob) => (BROWSER_IMAGE.test(photo.mimeType) ? blob : await toDisplayable(blob, photo.fileName)))
      .then((b) => {
        if (!alive) return;
        if (!b) return setFailed(true);
        made = URL.createObjectURL(b);
        setUrl(made);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [photo, active]);
  return (
    <div className="absolute will-change-transform" style={style}>
      {url ? (
        <img src={url} alt={photo.title} draggable={false} className="absolute inset-0 size-full object-contain" />
      ) : active ? (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="glass glass-dark h-9 gap-2 px-4 text-[13px] font-medium">
            {failed ? 'No preview for this format. Use Download original.' : 'Converting on this device…'}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function Details({ photo, album, editable, dark }: { photo: Photo; album?: { id: string; title: string }; editable: boolean; dark?: boolean }) {
  const mp = ((photo.width * photo.height) / 1e6).toFixed(0);
  const processing = useIsProcessing(photo.id);
  const rows = [
    { icon: Calendar, primary: formatDateTime(photo.takenAt), secondary: `Added ${formatDate(photo.addedAt)}` },
    {
      icon: FileImage,
      primary: photo.fileName,
      secondary: `${photo.width.toLocaleString()} × ${photo.height.toLocaleString()} · ${mp} MP · ${formatBytes(photo.bytes)}`,
    },
    ...(photo.camera ? [{ icon: Camera, primary: photo.camera, secondary: [photo.lens, photo.exposure].filter(Boolean).join(' · ') || (photo.isVideo ? 'Video' : 'Photo') }] : []),
    ...(photo.gps ? [{ icon: MapPin, primary: photo.location || `${photo.gps.lat.toFixed(4)}, ${photo.gps.lng.toFixed(4)}`, secondary: 'Location' }] : []),
    ...(photo.addedByName ? [{ icon: BookImage, primary: photo.addedByName, secondary: 'Added by' }] : []),
  ];
  const muted = dark ? 'text-white/55' : 'text-muted';
  return (
    <div className={cn(dark && 'mt-6')}>
      {editable && <DetailsEditor photo={photo} dark={dark} />}
      {processing && (
        <p className={cn('mb-5 flex items-center gap-2 rounded-xl px-3 py-2 text-[12.5px] font-medium', dark ? 'bg-white/[0.06] text-white/80' : 'bg-surface-2 text-muted')}>
          <CloudCog size={15} className="shrink-0 animate-pulse" /> Still processing. It’s safe, and visible on this device.
        </p>
      )}
      <ul className="flex flex-col gap-5">
        {rows.map(({ icon: Icon, primary, secondary }) => (
          <li key={primary + secondary} className="flex gap-3.5">
            <Icon size={19} className={cn('mt-0.5 shrink-0', muted)} aria-hidden />
            <div className="min-w-0">
              <p className={cn('break-words text-[14px] font-semibold', dark ? 'text-white' : 'text-fg')}>{primary}</p>
              <p className={cn('text-[13px]', muted)}>{secondary}</p>
            </div>
          </li>
        ))}
      </ul>
      {album && (
        <div className="mt-7">
          <Link
            to={`/albums/${album.id}`}
            className={cn('mb-3 inline-flex rounded-full px-3 py-1 text-[12.5px] font-semibold', dark ? 'bg-white/10 text-white hover:bg-white/15' : 'bg-primary-soft text-primary-soft-fg')}
          >
            {album.title}
          </Link>
          <CommentsList albumId={album.id} itemId={photo.id} dark={dark} />
        </div>
      )}
    </div>
  );
}

function localStorageGet(k: string) {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function localStorageSet(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
}
