/** Liquid glass on the extension's own pages (popup, fingerprint window, in-page frames). */
import { startLiquidGlass as start, syncGlassVars as sync, type GlassSource } from '../../../src/utils/glass/engine';
import { glassPrefs, onGlassChange } from './glassPrefs';

/** Elements that get the lens. Coloured buttons (primary/danger) are opaque, so bending is invisible there. */
const SELECTOR = '.pane, .input, .glass:not(.glass-primary):not(.glass-danger):not(.glass-dark)';
const source: GlassSource = { get: glassPrefs, subscribe: onGlassChange };

/** Tint, rim and shadow variables only (the in-page frames: the lens itself is drawn by the content script). */
export const syncGlassVars = () => sync(source);

/** Turns on liquid glass for this extension page and keeps it in step with the user's settings. */
export const startLiquidGlass = () => { start({ selector: SELECTOR, source }); };
