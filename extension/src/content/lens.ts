/**
 * Liquid glass for the in-page frames (fill menu, save prompt, warning bar).
 *
 * Chrome applies an SVG lens filter in backdrop-filter to ordinary elements but not to an <iframe>,
 * so each frame gets a twin <div> right behind it, inside the same closed shadow root, at the same
 * position, size and corner radius. The twin bends, frosts and shadows the website behind; the frame
 * on top is transparent and draws only the tint, rim light and content (see inline.css).
 *
 * Settings come from chrome.storage.local (the user's Glass settings), never the page's storage.
 */
import { GLASS_KEY, normalizeGlass, type GlassPrefs } from '../shared/glassPrefs';
import { bezelFor, filterMarkup, refractionField } from '../../../src/utils/glass/math';

const SVG = 'http://www.w3.org/2000/svg';

export function attachLenses(shadow: ShadowRoot, frames: HTMLIFrameElement[], signal: AbortSignal, alive: () => boolean) {
  let prefs: GlassPrefs = normalizeGlass(null);
  /** Some sites forbid data: images (CSP img-src); then the map can't load, so use frost only. */
  let mapsAllowed: boolean | null = null;

  const host = document.createElementNS(SVG, 'svg');
  host.setAttribute('width', '0');
  host.setAttribute('height', '0');
  host.setAttribute('aria-hidden', 'true');
  host.style.position = 'fixed';
  const defs = document.createElementNS(SVG, 'defs');
  host.append(defs);
  shadow.prepend(host);

  const filters = new Map<string, string>();
  let built = '';
  const lenses = frames.map((frame) => {
    const lens = document.createElement('div');
    lens.className = 'lens';
    frame.before(lens); // earlier in the shadow root = painted under the frame
    return lens;
  });

  const filterFor = (w: number, h: number, r: number) => {
    const sig = `${prefs.refraction}|${prefs.dispersion}`;
    if (sig !== built) { built = sig; filters.clear(); defs.replaceChildren(); }
    const key = `${w}x${h}r${r}`;
    let id = filters.get(key);
    if (!id) {
      id = `mlg${filters.size}`;
      const bezel = Math.round(bezelFor(w, h, r));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.putImageData(new ImageData(refractionField(w, h, r, bezel), w, h), 0, 0);
      defs.insertAdjacentHTML('beforeend', filterMarkup(id, w, h, canvas.toDataURL('image/png'), bezel * 2.1 * (prefs.refraction / 100), prefs.dispersion));
      filters.set(key, id);
    }
    return id;
  };

  const sync = (i: number) => {
    const frame = frames[i];
    const lens = lenses[i];
    if (frame.style.display !== 'block') { lens.style.display = 'none'; return; }
    const rect = frame.getBoundingClientRect();
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    if (!w || !h) { lens.style.display = 'none'; return; }
    const r = Math.round(Math.min(parseFloat(getComputedStyle(frame).borderTopLeftRadius) || 0, w / 2, h / 2));
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    if (prefs.classic) {
      // The original in-page glass: a strong frost and a soft shadow, no bending.
      lens.style.cssText = `display:block; position:fixed; left:${rect.left}px; top:${rect.top}px; width:${w}px; height:${h}px; border-radius:${r}px; pointer-events:none; backdrop-filter:blur(26px) saturate(185%); box-shadow:0 18px 48px -12px rgb(10 8 30 / 0.45), 0 4px 14px rgb(10 8 30 / 0.18);`;
      return;
    }
    const bend = prefs.refraction > 0 && mapsAllowed === true && w <= 1600 && h <= 1600;
    const backdrop = bend ? `blur(${prefs.frost}px) url(#${filterFor(w, h, r)}) saturate(170%)` : `blur(${Math.max(prefs.frost, 6)}px) saturate(170%)`;
    const depth = prefs.depth ? `0 18px 48px -12px rgb(10 8 30 / ${dark ? 0.6 : 0.4}), 0 4px 14px rgb(10 8 30 / 0.16)` : 'none';
    lens.style.cssText = `display:block; position:fixed; left:${rect.left}px; top:${rect.top}px; width:${w}px; height:${h}px; border-radius:${r}px; pointer-events:none; backdrop-filter:${backdrop}; box-shadow:${depth};`;
  };
  const syncAll = () => frames.forEach((_, i) => sync(i));

  const mo = new MutationObserver((records) => { for (const rec of records) sync(frames.indexOf(rec.target as HTMLIFrameElement)); });
  frames.forEach((f) => mo.observe(f, { attributes: true, attributeFilter: ['style', 'class', 'src'] }));
  addEventListener('resize', syncAll, { passive: true, signal });

  // Can this page load data: images (the displacement maps)?
  const probe = new Image();
  probe.onload = () => { mapsAllowed = true; syncAll(); };
  probe.onerror = () => { mapsAllowed = false; syncAll(); };
  probe.src = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

  const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && GLASS_KEY in changes) { prefs = normalizeGlass(changes[GLASS_KEY].newValue); syncAll(); }
  };
  if (alive()) {
    try {
      chrome.storage.onChanged.addListener(onChange);
      void chrome.storage.local.get(GLASS_KEY).then((s) => { prefs = normalizeGlass(s[GLASS_KEY]); syncAll(); }, () => {});
    } catch { /* orphaned script */ }
  }
  signal.addEventListener('abort', () => {
    mo.disconnect();
    try { chrome.storage.onChanged.removeListener(onChange); } catch { /* orphaned */ }
  });
  syncAll();
}
