/**
 * Real liquid glass: each glass element bends what's behind it like a thick lens with a rounded rim.
 *
 * For every element size we draw a displacement map: zero in the flat middle, rising towards the rim,
 * pointing inwards along the rim's normal. An SVG filter (feDisplacementMap) then samples the backdrop
 * through that map, so content behind the edge is pulled and curved the way light bends through the
 * curved edge of glass. Optional chromatic dispersion displaces red/green/blue by slightly different
 * amounts, giving the faint colour fringes real glass has.
 *
 * Only Chromium supports SVG filters in backdrop-filter. Elsewhere (and on touch devices, to keep
 * scrolling smooth) the glass still gets the user's frost, tint, rim light and shadow, without bending.
 *
 * Each element gets `--lg-backdrop` (its own lens); the stylesheet applies it under `html.lg`.
 */
import { TINTS, type GlassPrefs } from './prefs';
import { bezelFor, filterMarkup, refractionField } from './math';

const SVG = 'http://www.w3.org/2000/svg';
const MAX_SIDE = 1600;

export interface GlassSource {
  get: () => GlassPrefs;
  subscribe: (listener: () => void) => () => void;
}

/** Whether this browser can bend the backdrop (SVG filters in backdrop-filter, and not a phone). */
export function canBend() {
  try {
    if (location.protocol === 'chrome-extension:') return true;
    const chromium = /Chrome\/\d/.test(navigator.userAgent) && !/\b(CriOS|FxiOS|EdgiOS)\b/.test(navigator.userAgent);
    return chromium && !matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

const maps = new Map<string, string>(); // geometry → PNG data URL

function mapUrl(w: number, h: number, r: number, bezel: number) {
  const key = `${w}x${h}r${r}b${bezel}`;
  let url = maps.get(key);
  if (!url) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.putImageData(new ImageData(refractionField(w, h, r, bezel), w, h), 0, 0);
    url = canvas.toDataURL('image/png');
    maps.set(key, url);
  }
  return url;
}

/** CSS variables for tint, rim light and shadow, and the html.lg switch (off = Classic). */
export function applyGlassVars(p: GlassPrefs) {
  const root = document.documentElement;
  // Classic = the original styles: the html.lg rules (and these variables) stay out of the way.
  if (root.classList.contains('lg') === p.classic) root.classList.toggle('lg', !p.classic);
  const dark = root.classList.contains('dark');
  const tint = TINTS[p.tint];
  const alpha = p.tint === 'none' ? 0 : (p.tintStrength / 100) * (p.tint === 'white' || p.tint === 'smoke' ? 0.7 : 0.5);
  const set = (k: string, v: string) => { if (root.style.getPropertyValue(k) !== v) root.style.setProperty(k, v); };
  set('--lg-tint', `rgb(${dark ? tint.dark : tint.light} / ${alpha.toFixed(3)})`);
  set('--lg-frost', `${p.frost}px`);
  set('--lg-frost-n', String(p.frost));
  set('--lg-rim', p.shine
    ? `inset 1.5px 1.5px 1px -0.5px rgb(255 255 255 / ${dark ? 0.42 : 0.9}), inset -1.5px -1.5px 1px -0.5px rgb(255 255 255 / ${dark ? 0.22 : 0.55}), inset 0 0 0 0.5px rgb(255 255 255 / ${dark ? 0.12 : 0.35}), inset 0 0 14px rgb(255 255 255 / ${dark ? 0.03 : 0.12})`
    : `inset 0 0 0 0.5px ${dark ? 'rgb(255 255 255 / 0.12)' : 'rgb(30 26 80 / 0.12)'}`);
  set('--lg-drop', p.depth ? `0 16px 36px -16px rgb(0 0 0 / ${dark ? 0.6 : 0.28}), 0 2px 6px -2px rgb(0 0 0 / ${dark ? 0.35 : 0.08})` : '0 0 #0000');
  set('--lg-drop-sm', p.depth ? `0 1px 2px rgb(0 0 0 / ${dark ? 0.35 : 0.08}), 0 6px 16px -8px rgb(0 0 0 / ${dark ? 0.6 : 0.22})` : '0 0 #0000');
}

/** Tint, rim and shadow variables only (pages whose lens is drawn elsewhere). */
export function syncGlassVars(source: GlassSource) {
  const run = () => applyGlassVars(source.get());
  source.subscribe(run);
  new MutationObserver(run).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  run();
}

/** Turns on liquid glass for every element matching `selector` and keeps it in step with the settings. */
export function startLiquidGlass({ selector, source }: { selector: string; source: GlassSource }) {
  const root = document.documentElement;
  const host = document.createElementNS(SVG, 'svg');
  host.setAttribute('aria-hidden', 'true');
  host.setAttribute('width', '0');
  host.setAttribute('height', '0');
  host.style.position = 'absolute';
  host.style.pointerEvents = 'none';
  const defs = document.createElementNS(SVG, 'defs');
  host.append(defs);
  document.body.append(host);

  const bendable = canBend();
  const filters = new Map<string, string>(); // geometry key → filter id
  const tracked = new Set<HTMLElement>();
  let built = '';
  let next = 0;

  const update = (el: HTMLElement) => {
    const p = source.get();
    const w = Math.round(el.offsetWidth);
    const h = Math.round(el.offsetHeight);
    if (p.classic || !bendable || p.refraction === 0 || !w || !h || w > MAX_SIDE || h > MAX_SIDE) {
      if (el.style.getPropertyValue('--lg-backdrop')) el.style.removeProperty('--lg-backdrop');
      return;
    }
    const r = Math.round(Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2));
    const bezel = Math.round(bezelFor(w, h, r));
    const key = `${w}x${h}r${r}`;
    let id = filters.get(key);
    if (!id) {
      id = `lg${next++}`;
      filters.set(key, id);
      const scale = bezel * 2.1 * (p.refraction / 100);
      defs.insertAdjacentHTML('beforeend', filterMarkup(id, w, h, mapUrl(w, h, r, bezel), scale, p.dispersion));
    }
    const value = `blur(${p.frost}px) url(#${id}) saturate(165%)`;
    if (el.style.getPropertyValue('--lg-backdrop') !== value) el.style.setProperty('--lg-backdrop', value);
  };

  const rebuild = () => {
    const p = source.get();
    const sig = `${p.refraction}|${p.dispersion}`;
    if (sig !== built) { built = sig; filters.clear(); defs.replaceChildren(); }
    applyGlassVars(p);
    for (const el of tracked) update(el);
  };

  const ro = new ResizeObserver((entries) => { for (const e of entries) update(e.target as HTMLElement); });
  const track = (el: Element) => {
    if (!(el instanceof HTMLElement) || tracked.has(el)) return;
    tracked.add(el);
    ro.observe(el);
  };
  const scan = (node: ParentNode) => {
    if (node instanceof Element && node.matches(selector)) track(node);
    node.querySelectorAll(selector).forEach(track);
  };
  const mo = new MutationObserver((records) => {
    let removed = false;
    for (const rec of records) {
      rec.addedNodes.forEach((n) => { if (n instanceof Element) scan(n); });
      if (rec.removedNodes.length) removed = true;
      if (rec.type === 'attributes' && rec.target instanceof Element && rec.target.matches(selector)) track(rec.target);
    }
    if (removed) for (const el of tracked) if (!el.isConnected) { ro.unobserve(el); tracked.delete(el); }
  });
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  scan(document.body);

  const unsubscribe = source.subscribe(rebuild);
  // Tint and rim colours differ between light and dark.
  const themeMo = new MutationObserver(() => applyGlassVars(source.get()));
  themeMo.observe(root, { attributes: true, attributeFilter: ['class'] });
  rebuild();

  return () => {
    unsubscribe();
    mo.disconnect();
    themeMo.disconnect();
    ro.disconnect();
    host.remove();
  };
}
