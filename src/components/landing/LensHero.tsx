import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { Scene, SCENE_KINDS } from './Scene';
import { prefersReducedMotion } from './scroll';
import { Media } from './Media';
import { fileNameFor, loadLensItems, type LensItem } from './lensMedia';
import { HeroDrop } from './HeroDrop';

type Tile = { key: string; ratio: number; item: LensItem | null; name: string; kind: (typeof SCENE_KINDS)[number]; seed: number; live: boolean };
/** Each live <video> is a decoder: all clips on desktop, fewer on phones (the rest show their poster). */
const maxLiveVideos = () => (window.matchMedia('(pointer: coarse)').matches ? 4 : 8);
/** The tilted light table: 10 columns across 130% of the viewport (min 1300px), so tiles are ~190px wide on a laptop. */
const COLS = 10;
const FIELD_VW = 1.3;
const FIELD_MIN = 1300;
const GAP_PX = 12;
/** The field is rotated by this much, so the visible band slopes across the columns. */
const TILT = Math.tan((10 * Math.PI) / 180);
/** Height/width limits so a panorama or a very tall screenshot still reads as a photo; anything beyond is cropped. */
const clampRatio = (r: number) => Math.min(2.2, Math.max(0.42, r));

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** 0 before a, 1 after b, eased in between. */
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * Masonry: each tile keeps its media's own aspect ratio and drops into the
 * currently shortest column until every column covers the tilted field.
 *
 * Most of the field is off-screen, so tiles that land in the part a visitor
 * actually sees (the "core") are filled first from a priority list: every clip,
 * interleaved with photos. That way every clip is visible and it's the
 * on-screen copy that plays; elsewhere only photos repeat.
 * With no media it lays out the drawn scenes the same way.
 */
function layoutTiles(items: LensItem[], allowVideo: boolean, vw: number, vh: number) {
  const fieldW = Math.max(vw * FIELD_VW, FIELD_MIN);
  const colW = (fieldW - (COLS - 1) * GAP_PX) / COLS;
  const gap = GAP_PX / colW;
  // Column height (in column widths) needed to cover the hero once tilted.
  const target = Math.max(6, (vh * 1.75) / colW);
  const mid = target / 2;
  // The on-screen window, in column units, pulled in a bit so half-hidden tiles don't count.
  const seen = Math.min(COLS, (vw / colW) * 0.84);
  const c0 = (COLS - seen) / 2;
  const band = (vh / colW) * 0.42;

  const sources = items.length
    ? items.map((item, n) => ({ item, name: fileNameFor(item, n), ratio: clampRatio(item.w && item.h ? item.h / item.w : 0.75) }))
    : SCENE_KINDS.flatMap(() => [0.75, 1.333].map((ratio) => ({ item: null, name: '', ratio })));
  const videos = sources.filter((s) => s.item?.type === 'video');
  const photos = sources.filter((s) => s.item?.type !== 'video');
  const core = Array.from({ length: Math.max(videos.length, photos.length) }, (_, i) => [videos[i], photos[i]]).flat().filter(Boolean);
  // Outside the core, repeat photos only: a second copy of a clip would just be a frozen frame.
  const filler = photos.length ? photos : sources;

  const cols = Array.from({ length: COLS }, () => ({ h: 0, tiles: [] as Tile[] }));
  const playing = new Set<LensItem>();
  const maxLive = allowVideo ? maxLiveVideos() : 0;
  let next = 0;
  let coreNext = 0;
  for (let placed = 0; placed < 220; placed++) {
    const open = cols.filter((c) => c.h < target);
    if (!open.length) break;
    const col = open.reduce((a, b) => (b.h < a.h ? b : a));
    const ci = cols.indexOf(col);
    // Where this tile's centre will sit relative to the visible band (odd columns are nudged up 9% in CSS).
    const dx = ci + 0.5 - COLS / 2;
    const centre = col.h + 0.4 - (ci % 2 ? target * 0.09 : 0);
    const inCore = ci + 0.5 >= c0 && ci + 0.5 <= c0 + seen && Math.abs(centre - (mid + dx * TILT)) < band;

    let s = inCore && coreNext < core.length ? core[coreNext++] : filler[next++ % filler.length];
    // Don't stack the same item directly on itself.
    const prev = col.tiles[col.tiles.length - 1];
    if (filler.length > 1 && prev?.item && prev.item === s.item) s = filler[next++ % filler.length];

    const live = !!s.item && s.item.type === 'video' && inCore && !playing.has(s.item) && playing.size < maxLive;
    if (live && s.item) playing.add(s.item);
    col.tiles.push({ key: `${placed}`, ratio: s.ratio, item: s.item, name: s.name, kind: SCENE_KINDS[(placed * 3) % SCENE_KINDS.length], seed: placed + 1, live });
    col.h += s.ratio + gap;
  }
  return { columns: cols.map((c) => c.tiles), fieldW };
}

const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
const randGlyph = () => GLYPHS[(Math.random() * GLYPHS.length) | 0];

/**
 * The hero: a light table of photos and clips you can only see through the lens.
 * Everywhere else the field is ciphertext.
 * - The lens follows the pointer (press to widen it), drifts on touch/idle, magnifies
 *   what's under it, and names the file it's decrypting.
 * - Scrolling opens it: the lens grows to show the whole wall, the table flattens,
 *   then everything seals back into ciphertext before the next section.
 * - Dropping a photo anywhere on it encrypts that photo in the tab (HeroDrop).
 */
export function LensHero({ children }: { children: ReactNode }) {
  const pin = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLElement>(null);
  const cipher = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const [items, setItems] = useState<LensItem[]>([]);

  // Load the real media set if one has been generated; otherwise the drawn scenes stay.
  useEffect(() => {
    let live = true;
    void loadLensItems().then((list) => {
      if (live && list.length) setItems(list);
    });
    return () => {
      live = false;
    };
  }, []);

  // Lay out for the current viewport; re-lay out when it changes size meaningfully.
  const [viewport, setViewport] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    let t = 0;
    const onResize = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => {
        setViewport((v) => (Math.abs(v.w - window.innerWidth) > 80 || Math.abs(v.h - window.innerHeight) > 120 ? { w: window.innerWidth, h: window.innerHeight } : v));
      }, 250);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  const { columns, fieldW } = useMemo(() => layoutTiles(items, !prefersReducedMotion(), viewport.w, viewport.h), [items, viewport]);

  // Ciphertext field that keeps re-encrypting itself. The grid is sized from the
  // real rendered glyph width (re-measured after the web font loads and on resize),
  // so rows always reach the right edge.
  useEffect(() => {
    const el = cipher.current;
    const root = hero.current;
    if (!el || !root) return;
    let rows: string[][] = [];
    const render = () => {
      el.textContent = rows.map((r) => r.join('')).join('\n');
    };
    const glyphWidth = () => {
      const probe = document.createElement('span');
      probe.textContent = 'M'.repeat(100);
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
      el.appendChild(probe);
      const width = probe.getBoundingClientRect().width / 100;
      probe.remove();
      return width > 2 ? width : 7.8;
    };
    const build = () => {
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 18;
      const cols = Math.ceil(root.clientWidth / glyphWidth()) + 4;
      const count = Math.ceil(root.clientHeight / lineHeight) + 2;
      if (rows.length === count && rows[0]?.length === cols) return;
      rows = Array.from({ length: count }, () => Array.from({ length: cols }, randGlyph));
      render();
    };
    build();
    void document.fonts?.ready.then(build);
    const ro = new ResizeObserver(build);
    ro.observe(root);
    if (prefersReducedMotion()) return () => ro.disconnect();
    let onScreen = true;
    const seen = new IntersectionObserver(([e]) => (onScreen = e.isIntersecting));
    seen.observe(root);
    const timer = window.setInterval(() => {
      if (!rows.length || document.hidden || !onScreen) return;
      const changes = Math.ceil(rows.length * rows[0].length * 0.035);
      for (let i = 0; i < changes; i++) {
        const row = rows[(Math.random() * rows.length) | 0];
        row[(Math.random() * row.length) | 0] = randGlyph();
      }
      render();
    }, 110);
    return () => {
      window.clearInterval(timer);
      seen.disconnect();
      ro.disconnect();
    };
  }, []);

  // Lens + scroll choreography, one rAF loop.
  useEffect(() => {
    const el = hero.current;
    const wrap = pin.current;
    if (!el || !wrap) return;
    const reduced = prefersReducedMotion();
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    let w = el.clientWidth;
    let h = el.clientHeight;
    let x = w * 0.62;
    let y = h * 0.42;
    let tx = x;
    let ty = y;
    let radius = 0;
    let pressed = false;
    let inside = false;
    let last = performance.now();
    let lastPick = 0;
    let shownName = '';
    let opened = false;
    let raf = 0;

    // Everything that moves gets its style written directly (no inherited CSS variables on the
    // hero, which would restyle all ~300 elements inside it every frame), and only when it changed.
    const q = <T extends HTMLElement>(sel: string) => el.querySelector<T>(sel);
    const nodes = {
      cipher: q('.lp-cipher'),
      reveal: q('.lp-reveal'),
      loupe: q('.lp-loupe'),
      mosaic: q('.lp-mosaic'),
      lens: q('.lp-lens'),
      shade: q('.lp-hero-shade'),
      statement: q('.lp-hero-statement'),
      lock: q('.lp-hero-lock'),
      copy: q('.lp-hero-copy'),
    };
    const written = new WeakMap<HTMLElement, Record<string, string>>();
    const put = (node: HTMLElement | null, prop: string, value: string) => {
      if (!node) return;
      const cache = written.get(node) ?? {};
      if (cache[prop] === value) return;
      cache[prop] = value;
      written.set(node, cache);
      node.style.setProperty(prop, value);
    };
    const n2 = (v: number) => v.toFixed(2);
    const n3 = (v: number) => v.toFixed(3);
    const apply = (lx: number, ly: number, lr: number, fade: number, open: number, seal: number, statement: number) => {
      const mask = `radial-gradient(circle ${lr.toFixed(1)}px at ${lx.toFixed(1)}px ${ly.toFixed(1)}px, #000 72%, transparent 100%)`;
      put(nodes.reveal, '-webkit-mask-image', mask);
      put(nodes.reveal, 'mask-image', mask);
      put(nodes.reveal, 'opacity', n3(1 - seal));
      put(nodes.loupe, 'transform-origin', `${lx.toFixed(1)}px ${ly.toFixed(1)}px`);
      put(nodes.loupe, 'transform', `scale(${n3(1.12 - 0.12 * open)})`);
      put(nodes.mosaic, 'transform', `translate(-50%, -50%) perspective(1600px) rotateX(${n2(24 - 14 * open)}deg) rotateZ(${n2(-10 + 4 * open)}deg) scale(${n3(1 - 0.06 * seal)})`);
      put(nodes.lens, 'transform', `translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px)`);
      put(nodes.lens, 'width', `${(lr * 2).toFixed(0)}px`);
      put(nodes.lens, 'height', `${(lr * 2).toFixed(0)}px`);
      put(nodes.lens, 'opacity', n3(clamp01(1 - open * 1.4)));
      put(nodes.cipher, 'opacity', n3(0.37 + 0.63 * seal));
      put(el.querySelector('.lp-hero-media'), 'opacity', n3(clamp01(1 - open + seal)));
      put(nodes.shade, 'opacity', n3(clamp01(1 - open * 0.75 + seal * 0.75)));
      put(nodes.statement, 'opacity', n3(statement));
      put(nodes.statement, 'transform', `scale(${n3(0.96 + statement * 0.04)})`);
      put(nodes.lock, 'opacity', n3(seal));
      put(nodes.lock, 'transform', `scale(${n3(0.6 + seal * 0.4)})`);
      put(nodes.copy, 'opacity', n3(1 - fade));
      put(nodes.copy, 'translate', `0 ${(fade * -56).toFixed(1)}px`);
    };

    const baseRadius = () => Math.max(96, Math.min(200, w * 0.13));
    // Fraction of the remaining distance to cover this frame, independent of refresh rate.
    const ease = (perFrameAt60: number, dt: number) => 1 - Math.pow(1 - perFrameAt60, dt / 16.67);

    // The file under the lens centre, for the label. Tiles carry their name in data-name.
    const pickName = (cx: number, cy: number) => {
      const r = el.getBoundingClientRect();
      const tile = document.elementsFromPoint(r.left + cx, r.top + cy).find((n) => n instanceof HTMLElement && n.classList.contains('lp-tile')) as HTMLElement | undefined;
      const name = tile?.dataset.name ?? '';
      if (name === shownName || !label.current) return;
      shownName = name;
      label.current.textContent = name;
      label.current.parentElement!.toggleAttribute('data-empty', !name);
    };

    // Only the clip under the lens plays (everything outside the lens is masked anyway).
    // More than one playing video inside the masked, tilted layer halves the frame rate on
    // integrated GPUs, so the rest hold their poster frame. While the hero opens, all hold.
    let playing: HTMLVideoElement | null = null;
    const pickClip = (cx: number, cy: number, lr: number, open: number) => {
      let best: HTMLVideoElement | null = null;
      if (open < 0.02 && !document.hidden) {
        const r = el.getBoundingClientRect();
        let bestD = lr * 0.6;
        el.querySelectorAll<HTMLVideoElement>('.lp-tile video').forEach((v) => {
          const b = v.getBoundingClientRect();
          // distance from the lens centre to the nearest point of the clip
          const dx = Math.max(b.left - r.left - cx, 0, cx - (b.right - r.left));
          const dy = Math.max(b.top - r.top - cy, 0, cy - (b.bottom - r.top));
          const d = Math.hypot(dx, dy);
          if (d < bestD) {
            bestD = d;
            best = v;
          }
        });
      }
      if (best === playing) return;
      playing?.pause();
      playing = best;
      void (playing as HTMLVideoElement | null)?.play().catch(() => undefined);
    };

    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(64, t - last);
      last = t;

      // Scroll progress through the pinned stretch (0 at the top, 1 when the next section arrives).
      const wr = wrap.getBoundingClientRect();
      const span = wr.height - window.innerHeight;
      const p = span > 1 ? clamp01(-wr.top / span) : 0;
      const fade = smooth(0, 0.22, p);
      const open = smooth(0.06, 0.5, p);
      const seal = smooth(0.72, 0.97, p);
      if (opened !== fade > 0.5) {
        opened = fade > 0.5;
        el.toggleAttribute('data-open', opened);
      }

      const tracking = fine && inside && open < 0.02;
      if (!tracking) {
        tx = w * (0.5 + 0.34 * Math.sin(t * 0.00027));
        ty = h * (0.5 + 0.24 * Math.sin(t * 0.00041 + 1.3));
      }
      const k = ease(tracking ? 0.38 : 0.06, dt);
      x += (tx - x) * k;
      y += (ty - y) * k;
      radius += (baseRadius() * (pressed ? 1.75 : 1) - radius) * ease(0.22, dt);

      // While opening, the lens glides to the centre and grows until it covers the screen.
      const cover = Math.hypot(w, h) * 0.75;
      const lx = x + (w / 2 - x) * open;
      const ly = y + (h / 2 - y) * open;
      const lr = radius + (cover - radius) * open;
      apply(lx, ly, lr, fade, open, seal, smooth(0.42, 0.56, p) * (1 - smooth(0.8, 0.95, p)));

      if (t - lastPick > 140) {
        lastPick = t;
        if (open < 0.05) pickName(lx, ly);
        pickClip(lx, ly, lr, open);
      }
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const r = el.getBoundingClientRect();
      tx = e.clientX - r.left;
      ty = e.clientY - r.top;
      inside = true;
    };
    const onLeave = () => {
      inside = false;
    };
    const onDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('a,button,input,[role="dialog"]')) return;
      pressed = true;
    };
    const onUp = () => {
      pressed = false;
    };
    const onResize = () => {
      w = el.clientWidth;
      h = el.clientHeight;
    };

    // Only run the loop while the pinned hero stretch is on screen.
    const io = new IntersectionObserver(([e]) => {
      if (reduced) return;
      if (e.isIntersecting && !raf) {
        last = performance.now();
        raf = requestAnimationFrame(loop);
      } else if (!e.isIntersecting && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
        playing?.pause();
        playing = null;
      }
    });
    io.observe(wrap);

    if (reduced) {
      radius = baseRadius();
      apply(x, y, radius, 0, 0, 0, 0);
      window.setTimeout(() => pickName(x, y), 600);
    } else {
      raf = requestAnimationFrame(loop);
    }
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  return (
    <div ref={pin} className="lp-hero-pin">
      <section ref={hero} className="lp-hero" aria-label="Moments">
        <div className="lp-hero-field" aria-hidden>
          {/* Backdrop: two figures against a blue light wall; the ciphertext and the lens sit on top. */}
          <Media name="hero" className="lp-hero-media" />
          <div ref={cipher} className="lp-cipher lp-mono" />
          <div className="lp-reveal">
            <div className="lp-loupe">
              <div className="lp-mosaic" style={{ width: fieldW, gap: GAP_PX }}>
                {columns.map((col, c) => (
                  <div key={c} className="lp-mosaic-col">
                    {col.map((t) => (
                      <div key={t.key} className="lp-tile" data-name={t.name || undefined} style={{ aspectRatio: `1 / ${t.ratio.toFixed(4)}` }}>
                        {t.item ? <LensTile item={t.item} live={t.live} /> : <Scene kind={t.kind} seed={t.seed} />}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="lp-lens">
            <span className="lp-lens-label lp-mono" data-empty>
              <i />
              <span ref={label} />
              <b>decrypted</b>
            </span>
          </div>
        </div>
        <div className="lp-hero-shade" aria-hidden />
        <p className="lp-hero-statement" aria-hidden>
          Only you hold the key.
        </p>
        <div className="lp-hero-lock" aria-hidden>
          <Lock size={30} />
        </div>
        <div className="lp-hero-copy">{children}</div>
        <HeroDrop target={hero} />
      </section>
    </div>
  );
}

function LensTile({ item, live }: { item: LensItem; live: boolean }) {
  const block = (e: { preventDefault: () => void }) => e.preventDefault();
  if (item.type === 'video' && live)
    return (
      <video
        src={item.src}
        poster={item.poster}
        muted
        loop
        playsInline
        preload="auto"
        draggable={false}
        disablePictureInPicture
        controlsList="nodownload noplaybackrate noremoteplayback"
        onContextMenu={block}
      />
    );
  return <img src={item.type === 'video' ? item.poster : item.src} alt="" loading="lazy" decoding="async" draggable={false} onContextMenu={block} />;
}
