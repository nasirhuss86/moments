import { useEffect, useRef } from 'react';
import { prefersReducedMotion } from './scroll';

/**
 * Footer art: a desert made of ciphertext, in pixel dots.
 *
 * Dunes are drawn as scrambled bits that keep shimmering (the land is ciphertext);
 * a camel caravan walks across, past a palm-fringed pond and a cactus. A day/night
 * cycle runs on its own: the sun arcs over by day, the moon and stars by night.
 * At rest everything is the site's violet monochrome; under the cursor a soft circle
 * shows the real colours (sand, palms, water, sky).
 *
 * Everything is procedural: a small field (1 cell = PITCH css px) is drawn ~30×/s,
 * scaled up with hard pixels, and a CSS grid overlay cuts the gaps between dots.
 * It only animates while on screen and draws one still frame for reduced motion.
 */
const PITCH = 3;
const CYCLE = 40; // seconds for a full day + night
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

// Materials
const SKY = 1;
const STAR = 2;
const SUN = 3;
const MOON = 4;
const WORD = 5;
const FAR = 6;
const NEAR = 7;
const GROUND = 8;
const CAMEL = 9;
const TRUNK = 10;
const LEAF = 11;
const CACTUS = 12;
const WATER = 13;
const RIDER = 14;
const SADDLE = 15;

/** True colours per material: [day, night]. */
const COLOR: Record<number, [[number, number, number], [number, number, number]]> = {
  [SKY]: [[120, 170, 235], [40, 52, 120]],
  [STAR]: [[255, 250, 220], [255, 250, 220]],
  [SUN]: [[255, 196, 84], [255, 160, 70]],
  [MOON]: [[236, 236, 214], [236, 236, 214]],
  [WORD]: [[214, 208, 250], [190, 184, 240]],
  [FAR]: [[222, 162, 96], [104, 98, 150]],
  [NEAR]: [[238, 188, 112], [126, 118, 168]],
  [GROUND]: [[206, 146, 82], [92, 86, 136]],
  [CAMEL]: [[168, 112, 62], [88, 70, 92]],
  [TRUNK]: [[140, 96, 58], [70, 58, 80]],
  [LEAF]: [[70, 168, 88], [40, 92, 84]],
  [CACTUS]: [[78, 158, 92], [44, 96, 86]],
  [WATER]: [[64, 156, 230], [70, 96, 190]],
  [RIDER]: [[244, 238, 222], [150, 150, 190]],
  [SADDLE]: [[204, 64, 64], [110, 50, 80]],
};

/** Pixel sprites: '#' / letters = filled cells, '.' = empty. */
const sprite = (rows: string[], map: Record<string, number>) => {
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const data = new Uint8Array(w * h);
  rows.forEach((r, y) => [...r].forEach((ch, x) => (data[y * w + x] = map[ch] ?? 0)));
  return { w, h, data };
};
// A dromedary walking right, with a rider on the hump (R robe, r reins, S saddle blanket).
const CAMEL_TOP = [
  '.........RR',
  '........RRRR',
  '.........RR',
  '........RRRR',
  '.......RRRRRR.........CC',
  '........RRRRRrrr.....CCCCC',
  '......SSRRRRSS..rrrrCCC',
  '.....CSSSSSSSSC.....CC',
  '....CCCCCRCCCCCC...CC',
  '...CCCCCCRCCCCCCC.CC',
  '..CCCCCCCCCCCCCCCCCC',
  '.CCCCCCCCCCCCCCCCCC',
  '.CCCCCCCCCCCCCCCCC',
  'C.CCCCCCCCCCCCCCC',
];
const CAMEL_MAP = { C: CAMEL, R: RIDER, r: RIDER, S: SADDLE };
// Two strides: back legs apart / front together, then the other way round.
const CAMEL_A = sprite(
  [
    ...CAMEL_TOP,
    '..CCCC.......CCC',
    '..C..C.......C.C',
    '.C...C.......C.C',
    '.C....C......C.C',
    'C.....C......C.C',
    'C.....C......C.C',
    'C.....C......C.C',
    'CC....CC....CC.CC',
  ],
  CAMEL_MAP,
);
const CAMEL_B = sprite(
  [
    ...CAMEL_TOP,
    '..CCCC.......CCCC',
    '...C.C......C...C',
    '...C.C......C...C',
    '...C.C.....C....C',
    '...C.C.....C.....C',
    '...C.C....C......C',
    '...C.C....C......C',
    '..CC.CC..CC.....CC',
  ],
  CAMEL_MAP,
);
const PALM = sprite(
  [
    '.....LL...LL.....',
    '...LLLLL.LLLLL...',
    '..LLL..LLLL..LLL.',
    '.LL...LLLLLL...LL',
    'LL...LL.TT.LL...L',
    'L...LL..TT..LL...',
    '...LL...TT...LL..',
    '..L.....TT.....L.',
    '........TT.......',
    '.........TT......',
    '.........TT......',
    '.........TT......',
    '.........TT......',
    '........TT.......',
    '........TT.......',
    '........TT.......',
    '.......TT........',
    '.......TT........',
    '.......TT........',
    '.......TT........',
    '.......TT........',
    '......TT.........',
    '......TT.........',
    '......TT.........',
    '......TT.........',
    '.....TTTT........',
  ],
  { L: LEAF, T: TRUNK },
);
const CACTUS_S = sprite(
  [
    '....##....',
    '...####...',
    '...####..#',
    '#..####..#',
    '#..####.##',
    '##.#######',
    '.########.',
    '...####...',
    '...####...',
    '...####...',
    '...####...',
    '...####...',
    '...####...',
  ],
  { '#': CACTUS },
);

/** Stable pseudo-random 0..1 from integers. */
const hash = (a: number, b: number, c: number) => {
  let h = (a * 374761393 + b * 668265263 + c * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function PixelFooter() {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const host = box.current;
    const cv = canvas.current;
    if (!host || !cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    let gw = 0;
    let gh = 0;
    let word = new Float32Array(0);
    let farH = new Float32Array(0);
    let nearH = new Float32Array(0);
    let mat = new Uint8Array(0);
    let val = new Float32Array(0);
    let img: ImageData | null = null;
    let raf = 0;
    let visible = false;
    const start = performance.now() - CYCLE * 0.12 * 1000; // open on a morning sky
    let lastDraw = 0;
    // cursor colour spotlight
    let cx = -999;
    let cy = -999;
    let hover = 0;
    let hoverTarget = 0;

    const layout = () => {
      gw = Math.ceil(host.clientWidth / PITCH);
      gh = Math.ceil(host.clientHeight / PITCH);
      cv.width = gw;
      cv.height = gh;
      cv.style.width = `${gw * PITCH}px`;
      cv.style.height = `${gh * PITCH}px`;
      img = ctx.createImageData(gw, gh);
      mat = new Uint8Array(gw * gh);
      val = new Float32Array(gw * gh);
      // Dunes don't move: compute their outlines once.
      farH = new Float32Array(gw);
      nearH = new Float32Array(gw);
      for (let x = 0; x < gw; x++) {
        farH[x] = gh * (0.58 + 0.07 * Math.sin(x * 0.021 + 1.1) + 0.035 * Math.sin(x * 0.057 + 0.4));
        nearH[x] = gh * (0.76 + 0.04 * Math.sin(x * 0.017 + 0.3) + 0.018 * Math.sin(x * 0.061 + 2));
      }
      // Faint wordmark in the sky.
      const off = document.createElement('canvas');
      off.width = gw;
      off.height = gh;
      const c = off.getContext('2d', { willReadFrequently: true })!;
      let size = gh * 0.42;
      c.font = `700 ${size}px Figtree, system-ui, sans-serif`;
      size *= Math.min(1, (gw * 0.6) / c.measureText('moments').width);
      c.font = `700 ${size}px Figtree, system-ui, sans-serif`;
      c.textAlign = 'center';
      c.fillText('moments', gw / 2, gh * 0.5);
      const data = c.getImageData(0, 0, gw, gh).data;
      word = new Float32Array(gw * gh);
      for (let i = 0; i < word.length; i++) word[i] = data[i * 4 + 3] / 255;
    };

    /** Sprites are drawn at 2× on roomy footers so the camels and palms read clearly. */
    // Real-world proportions: a date palm stands several times taller than a camel with its
    // rider, so trees and the cactus are drawn at 2× and the camels at 1×.
    const TREE = 2;
    const CAMEL_SIZE = 1;
    /** Draws a sprite at `scale`× with its bottom-left at (x, baseY). */
    const blit = (s: { w: number; h: number; data: Uint8Array }, x: number, baseY: number, v: number, scale: number) => {
      const top = Math.round(baseY) - s.h * scale + 1;
      const left = Math.round(x);
      for (let sy = 0; sy < s.h * scale; sy++) {
        const y = top + sy;
        if (y < 0 || y >= gh) continue;
        for (let sx = 0; sx < s.w * scale; sx++) {
          const m = s.data[Math.floor(sy / scale) * s.w + Math.floor(sx / scale)];
          const gx = left + sx;
          if (!m || gx < 0 || gx >= gw) continue;
          mat[y * gw + gx] = m;
          val[y * gw + gx] = v;
        }
      }
    };

    const frame = (now: number) => {
      if (!img) return;
      const t = (now - start) / 1000;
      const phase = (t / CYCLE) % 1; // 0..0.5 day (sun), 0.5..1 night (moon)
      const day = smooth(-0.12, 0.22, Math.sin(phase * Math.PI * 2));
      const night = 1 - day;
      const horizon = gh * 0.62;
      const tick = Math.floor(t * 4); // the land re-scrambles slowly, like heat shimmer
      hover += (hoverTarget - hover) * 0.15;

      // Sun by day, moon by night, each arcing left → right.
      const arc = (p: number) => ({ x: gw * (0.08 + 0.84 * p), y: horizon - Math.sin(p * Math.PI) * gh * 0.46 });
      const sun = arc(Math.min(1, phase / 0.5));
      const moon = arc(Math.min(1, Math.max(0, (phase - 0.5) / 0.5)));
      const bodyR = Math.max(4, gh * 0.065);
      const bodyR2 = bodyR * bodyR;

      // 1 · sky, stars, sun/moon, wordmark, dunes
      for (let y = 0; y < gh; y++) {
        const fy = y / gh;
        for (let x = 0; x < gw; x++) {
          const i = y * gw + x;
          let m = SKY;
          let v = (0.02 + 0.05 * day) * (0.3 + fy);
          if (y < farH[x]) {
            if (night > 0.25 && hash(x, y, 3) > 0.992) {
              m = STAR;
              v = 0.75 * night * (0.55 + 0.45 * Math.sin(t * 2.5 + hash(x, y, 5) * 6.3));
            }
            if (phase < 0.5) {
              const dx = x - sun.x;
              const dy = y - sun.y;
              const d2 = dx * dx + dy * dy;
              if (d2 < bodyR2) {
                m = SUN;
                v = 0.85;
              } else if (d2 < bodyR2 * 3.2) v = Math.max(v, 0.16 * (1 - d2 / (bodyR2 * 3.2)) + 0.05);
            } else {
              const dx = x - moon.x;
              const dy = y - moon.y;
              const ox = x - (moon.x + bodyR * 0.45);
              const oy = y - (moon.y - bodyR * 0.2);
              if (dx * dx + dy * dy < bodyR2 && ox * ox + oy * oy > bodyR2 * 0.8) {
                m = MOON;
                v = 0.8;
              }
            }
            const w = word[i];
            if (w > 0.3 && m === SKY) {
              m = WORD;
              v = 0.2 + w * 0.22;
            }
          } else if (y < nearH[x]) {
            m = FAR;
            v = y - farH[x] < 1 ? 0.55 : 0.14 + ((y - farH[x]) / gh) * 0.45;
          } else {
            m = y - nearH[x] < 1 ? NEAR : y > gh * 0.9 ? GROUND : NEAR;
            v = y - nearH[x] < 1 ? 0.7 : 0.24 + ((y - nearH[x]) / gh) * 0.45;
          }
          mat[i] = m;
          val[i] = v;
        }
      }

      // 2 · the oasis: a pond with a palm either side, and a cactus further out
      const pondX = Math.round(gw * 0.7);
      const pondY = nearH[pondX] + 4;
      const prx = Math.max(10, gw * 0.04);
      const pry = 4;
      for (let y = Math.floor(pondY - pry); y <= pondY + pry; y++) {
        for (let x = Math.floor(pondX - prx); x <= pondX + prx; x++) {
          if (x < 0 || x >= gw || y < 0 || y >= gh) continue;
          const dx = (x - pondX) / prx;
          const dy = (y - pondY) / pry;
          if (dx * dx + dy * dy < 1) {
            const i = y * gw + x;
            mat[i] = WATER;
            val[i] = 0.5 + (hash(x, y, Math.floor(t * 3)) > 0.82 ? 0.4 : 0); // glints
          }
        }
      }
      const palmW = PALM.w * TREE;
      const leftPalm = Math.round(pondX - prx - palmW * 0.75);
      const rightPalm = Math.round(pondX + prx - palmW * 0.3);
      blit(PALM, leftPalm, nearH[Math.min(gw - 1, Math.max(0, leftPalm + Math.round(palmW / 2)))] + 2, 0.8, TREE);
      blit(PALM, rightPalm, nearH[Math.min(gw - 1, Math.max(0, rightPalm + Math.round(palmW / 2)))] + 2, 0.8, TREE);
      const cactusX = Math.round(gw * 0.16);
      blit(CACTUS_S, cactusX, nearH[Math.min(gw - 1, cactusX + 4 * TREE)] + 2, 0.8, TREE);

      // 3 · the caravan, walking left → right along the near dune
      const span = gw + 110 * CAMEL_SIZE;
      for (let k = 0; k < 3; k++) {
        const x = ((t * Math.max(4, gw * 0.012) + k * 34 * CAMEL_SIZE) % span) - 45 * CAMEL_SIZE;
        const frameSprite = Math.floor(t * 4 + k) % 2 ? CAMEL_B : CAMEL_A;
        const footX = Math.min(gw - 1, Math.max(0, Math.round(x + 9 * CAMEL_SIZE)));
        blit(frameSprite, x, nearH[footX] + 2 + (Math.floor(t * 4 + k) % 2 ? 0 : -1), 0.85, CAMEL_SIZE);
      }

      // 4 · colour + dither
      const R = Math.max(26, gh * 0.5);
      const px = img.data;
      for (let y = 0; y < gh; y++) {
        const row = (y & 3) * 4;
        for (let x = 0; x < gw; x++) {
          const i = y * gw + x;
          const m = mat[i];
          const v = val[i];
          const land = m === FAR || m === NEAR || m === GROUND;
          // the land is ciphertext (random bits); everything else is clean ordered dither
          const on = land ? hash(x, y, tick) < v * 0.85 : v > BAYER[row + (x & 3)];
          const o = i * 4;
          if (!on) {
            px[o + 3] = 0;
            continue;
          }
          // monochrome: land violet, objects bright lavender, sky soft lavender
          // (the rider is a touch brighter and the saddle more violet, so they read on the camel)
          const soft = m === SKY || m === WORD;
          let r = land ? 146 : soft ? 150 : m === RIDER ? 246 : m === SADDLE ? 160 : 214;
          let g = land ? 130 : soft ? 142 : m === RIDER ? 244 : m === SADDLE ? 136 : 208;
          let b = land ? 236 : soft ? 210 : m === RIDER ? 255 : m === SADDLE ? 255 : 250;
          if (hover > 0.01) {
            const dx = x - cx;
            const dy = (y - cy) * 1.1;
            const d = Math.sqrt(dx * dx + dy * dy);
            const h = hover * (1 - smooth(R * 0.55, R, d));
            if (h > 0) {
              const [cd, cn] = COLOR[m];
              const tr = cd[0] * day + cn[0] * night;
              const tg = cd[1] * day + cn[1] * night;
              const tb = cd[2] * day + cn[2] * night;
              r += (tr - r) * h;
              g += (tg - g) * h;
              b += (tb - b) * h;
            }
          }
          px[o] = r;
          px[o + 1] = g;
          px[o + 2] = b;
          px[o + 3] = 70 + v * 185;
        }
      }
      ctx.putImageData(img, 0, 0);
    };

    // ~30 fps is plenty for pixel art and halves the work.
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - lastDraw < 31) return;
      lastDraw = now;
      frame(now);
    };
    const play = () => {
      if (!raf && visible && !prefersReducedMotion()) raf = requestAnimationFrame(loop);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };

    const onMove = (e: PointerEvent) => {
      const r = host.getBoundingClientRect();
      cx = (e.clientX - r.left) / PITCH;
      cy = (e.clientY - r.top) / PITCH;
      hoverTarget = 1;
      if (!raf) {
        hover = 1; // reduced motion: no easing loop, so apply the colours directly
        frame(performance.now());
      }
    };
    const onLeave = () => {
      hoverTarget = 0;
      if (!raf) {
        hover = 0;
        frame(performance.now());
      }
    };

    const rebuild = () => {
      layout();
      frame(performance.now());
    };
    rebuild();
    void document.fonts?.ready.then(rebuild);
    const ro = new ResizeObserver(rebuild);
    ro.observe(host);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) play();
      else stop();
    });
    io.observe(host);
    host.addEventListener('pointermove', onMove);
    host.addEventListener('pointerleave', onLeave);
    return () => {
      stop();
      ro.disconnect();
      io.disconnect();
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  return (
    <div ref={box} className="lp-pixelfoot" aria-hidden>
      <canvas ref={canvas} />
    </div>
  );
}
