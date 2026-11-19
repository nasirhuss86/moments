/**
 * Liquid-glass preferences, shared by the website and the browser extension: how strongly glass bends
 * what's behind it, how frosted and tinted it is, and its light effects. Pure data (no storage), so
 * each side keeps them its own way: the website on the account, the extension in chrome.storage.
 */
export const TINTS = {
  none: { label: 'Clear', light: '255 255 255', dark: '255 255 255', swatch: 'transparent' },
  white: { label: 'Frost', light: '255 255 255', dark: '210 214 230', swatch: '#ffffff' },
  smoke: { label: 'Smoke', light: '28 30 38', dark: '0 0 0', swatch: '#2a2c35' },
  brand: { label: 'Indigo', light: '73 56 245', dark: '120 108 255', swatch: '#4938f5' },
  sky: { label: 'Sky', light: '10 132 255', dark: '64 160 255', swatch: '#0a84ff' },
  mint: { label: 'Mint', light: '16 185 129', dark: '52 211 153', swatch: '#10b981' },
  amber: { label: 'Amber', light: '245 158 11', dark: '251 191 36', swatch: '#f59e0b' },
  rose: { label: 'Rose', light: '236 72 153', dark: '244 114 182', swatch: '#ec4899' },
} as const;
export type TintId = keyof typeof TINTS;

export type GlassPrefs = {
  /** The original Moments glass (fixed blur, tint and rim): the default. Any adjustment turns it off. */
  classic: boolean;
  /** How far the rim bends the background, 0–100. */
  refraction: number;
  /** Background blur in px, 0–20. */
  frost: number;
  tint: TintId;
  /** Tint opacity, 0–100. */
  tintStrength: number;
  /** Colour fringes where the rim bends light (chromatic dispersion). */
  dispersion: boolean;
  /** Specular highlight along the rim. */
  shine: boolean;
  /** Soft shadow under panes. */
  depth: boolean;
};

export const PRESETS = {
  // Classic's numbers only seed the sliders when you start adjusting; Classic itself uses the original CSS.
  classic: { label: 'Classic', prefs: { classic: true, refraction: 0, frost: 20, tint: 'white', tintStrength: 60, dispersion: false, shine: true, depth: false } },
  liquid: { label: 'Liquid', prefs: { classic: false, refraction: 70, frost: 1.5, tint: 'white', tintStrength: 14, dispersion: true, shine: true, depth: true } },
  frosted: { label: 'Frosted', prefs: { classic: false, refraction: 40, frost: 12, tint: 'white', tintStrength: 38, dispersion: false, shine: true, depth: true } },
  tinted: { label: 'Tinted', prefs: { classic: false, refraction: 60, frost: 4, tint: 'brand', tintStrength: 22, dispersion: true, shine: true, depth: true } },
} as const satisfies Record<string, { label: string; prefs: GlassPrefs }>;
export type PresetId = keyof typeof PRESETS;
export const DEFAULT_GLASS: GlassPrefs = PRESETS.classic.prefs;

const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** Accepts anything (storage can hold old or hand-edited values) and returns valid prefs. */
export function normalizeGlass(v: unknown): GlassPrefs {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const d = DEFAULT_GLASS;
  return {
    classic: typeof o.classic === 'boolean' ? o.classic : d.classic,
    refraction: clamp(o.refraction, 0, 100, d.refraction),
    frost: clamp(o.frost, 0, 20, d.frost),
    tint: typeof o.tint === 'string' && o.tint in TINTS ? (o.tint as TintId) : d.tint,
    tintStrength: clamp(o.tintStrength, 0, 100, d.tintStrength),
    dispersion: typeof o.dispersion === 'boolean' ? o.dispersion : d.dispersion,
    shine: typeof o.shine === 'boolean' ? o.shine : d.shine,
    depth: typeof o.depth === 'boolean' ? o.depth : d.depth,
  };
}

/** Adjusting anything leaves Classic (a preset or reset passes its own `classic`). */
export const adjustGlass = (prefs: GlassPrefs, patch: Partial<GlassPrefs>) => normalizeGlass({ ...prefs, classic: false, ...patch });

/** Which preset these prefs are, if any (otherwise the user has a custom mix). */
export function presetOf(p: GlassPrefs): PresetId | null {
  for (const [id, { prefs }] of Object.entries(PRESETS)) {
    if ((Object.keys(prefs) as (keyof GlassPrefs)[]).every((k) => prefs[k] === p[k])) return id as PresetId;
  }
  return null;
}
