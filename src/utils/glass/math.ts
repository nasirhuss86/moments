// Lens geometry for the liquid-glass engine (no DOM, so it is unit-tested in Node).

/** Lens strength across the rim: t = 0 at the edge, 1 where the flat middle starts. */
export function rimProfile(t: number) {
  const u = 1 - Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u) * u; // smooth: steep near the edge, easing to zero
}

/**
 * RGBA displacement field for a rounded rectangle (w×h px, corner radius r, rim width bezel).
 * R = horizontal, G = vertical, 128 = no displacement. Vectors point inward (towards the middle).
 */
export function refractionField(w: number, h: number, r: number, bezel: number) {
  const data = new Uint8ClampedArray(w * h * 4);
  const hw = w / 2;
  const hh = h / 2;
  r = Math.min(r, hw, hh);
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const x = px + 0.5 - hw;
      const y = py + 0.5 - hh;
      const qx = Math.abs(x) - (hw - r);
      const qy = Math.abs(y) - (hh - r);
      // Signed distance to the rounded-rect edge (positive inside).
      const inside = -(Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r);
      let vx = 0;
      let vy = 0;
      if (inside > 0 && inside < bezel) {
        let nx: number;
        let ny: number;
        if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy); nx = qx / l; ny = qy / l; }
        else if (qx > qy) { nx = 1; ny = 0; }
        else { nx = 0; ny = 1; }
        const m = rimProfile(inside / bezel);
        vx = -nx * Math.sign(x || 1) * m;
        vy = -ny * Math.sign(y || 1) * m;
      }
      const k = (py * w + px) * 4;
      data[k] = 128 + vx * 127;
      data[k + 1] = 128 + vy * 127;
      data[k + 2] = 128;
      data[k + 3] = 255;
    }
  }
  return data;
}

/** Rim width for an element: follows its corner radius, within sensible bounds. */
export const bezelFor = (w: number, h: number, r: number) => Math.max(4, Math.min(r * 0.85, Math.min(w, h) / 2, 24));

/** SVG filter that bends the backdrop through a displacement map (optionally splitting R/G/B). */
export function filterMarkup(id: string, w: number, h: number, url: string, scale: number, dispersion: boolean) {
  const displace = (name: string, s: number) =>
    `<feDisplacementMap in="SourceGraphic" in2="map" scale="${s.toFixed(1)}" xChannelSelector="R" yChannelSelector="G" result="${name}"/>`;
  const only = (from: string, row: number, name: string) => {
    const m = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0];
    m[row * 5 + row] = 1;
    return `<feColorMatrix in="${from}" type="matrix" values="${m.join(' ')}" result="${name}"/>`;
  };
  const body = dispersion
    ? displace('dr', scale * 1.05) + only('dr', 0, 'cr') + displace('dg', scale) + only('dg', 1, 'cg') + displace('db', scale * 0.95) + only('db', 2, 'cb')
      + '<feComposite in="cr" in2="cg" operator="arithmetic" k2="1" k3="1" result="rg"/><feComposite in="rg" in2="cb" operator="arithmetic" k2="1" k3="1"/>'
    : displace('d', scale);
  return `<filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">`
    + `<feImage href="${url}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="raw"/>`
    + '<feGaussianBlur in="raw" stdDeviation="1.2" result="map"/>'
    + body + '</filter>';
}
