import assert from 'node:assert/strict';
import test from 'node:test';
import { bezelFor, refractionField, rimProfile } from '../src/shared/liquidGlassMath.ts';
import { DEFAULT_GLASS, PRESETS, normalizeGlass, presetOf } from '../src/shared/glassPrefs.ts';

const at = (f, w, x, y) => { const k = (y * w + x) * 4; return [f[k] - 128, f[k + 1] - 128]; };

test('rim profile is strongest at the edge and flat in the middle', () => {
  assert.equal(rimProfile(0), 1);
  assert.equal(rimProfile(1), 0);
  assert.ok(rimProfile(0.2) > rimProfile(0.5) && rimProfile(0.5) > rimProfile(0.8));
});

test('displacement points inward at the rim and is zero in the middle', () => {
  const w = 120, h = 80, f = refractionField(w, h, 20, 16);
  assert.deepEqual(at(f, w, 60, 40), [0, 0], 'flat middle');
  const [lx, ly] = at(f, w, 1, 40);
  assert.ok(lx > 60 && ly === 0, 'left edge pulls from the right');
  const [rx] = at(f, w, w - 2, 40);
  assert.ok(rx < -60, 'right edge pulls from the left');
  const [, ty] = at(f, w, 60, 1);
  assert.ok(ty > 60, 'top edge pulls from below');
  const [cx, cy] = at(f, w, 8, 8);
  assert.ok(cx > 0 && cy > 0 && Math.abs(cx - cy) <= 2, 'rounded corner pulls diagonally');
  assert.deepEqual(at(f, w, 0, 0), [0, 0], 'outside the rounded corner: untouched');
});

test('rim width follows the corner radius within bounds', () => {
  assert.equal(bezelFor(300, 200, 22), 22 * 0.85);
  assert.equal(bezelFor(32, 32, 16), 13.6);
  assert.equal(bezelFor(400, 400, 200), 24, 'capped');
  assert.equal(bezelFor(40, 40, 0), 4, 'square corners still get a thin rim');
});

test('prefs are validated and presets recognised', () => {
  assert.deepEqual(normalizeGlass(null), DEFAULT_GLASS);
  const n = normalizeGlass({ refraction: 500, frost: -3, tint: 'neon', tintStrength: 'x', shine: 'yes' });
  assert.equal(n.refraction, 100);
  assert.equal(n.frost, 0);
  assert.equal(n.tint, DEFAULT_GLASS.tint);
  assert.equal(n.tintStrength, DEFAULT_GLASS.tintStrength);
  assert.equal(n.shine, DEFAULT_GLASS.shine);
  assert.equal(presetOf(PRESETS.frosted.prefs), 'frosted');
  assert.equal(DEFAULT_GLASS.classic, true, 'the original glass is the default');
  assert.equal(presetOf(DEFAULT_GLASS), 'classic');
  assert.equal(normalizeGlass({}).classic, true, 'nothing saved yet: classic');
  assert.equal(presetOf({ ...PRESETS.classic.prefs, classic: false }), null, 'adjusted from classic = custom');
  assert.equal(presetOf({ ...PRESETS.frosted.prefs, refraction: 41 }), null, 'any change makes it custom');
});
