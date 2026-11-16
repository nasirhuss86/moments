// Rasterises the Moments mark (public/favicon.svg: white rounded square, two triangles) into the
// PNG sizes Chrome needs. No image libraries: 4×4 supersampling and Node's zlib for PNG encoding.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
mkdirSync(out, { recursive: true });

// Shapes in the SVG's 40×40 space (the triangles sit 6 units down; stroke-width 3 rounds them out a little).
const tri = (pts, color) => ({ pts: pts.map(([x, y]) => [x, y + 6]), color });
const SHAPES = [
  tri([[25.5, 6.5], [38, 26], [13, 26]], [0x8a, 0x7c, 0xfd]),
  tri([[14.5, 3], [27.5, 26], [1.5, 26]], [0x49, 0x38, 0xf5]),
];

function inRoundedRect(x, y) {
  const r = 10;
  if (x < 0 || y < 0 || x > 40 || y > 40) return false;
  const cx = Math.min(Math.max(x, r), 40 - r);
  const cy = Math.min(Math.max(y, r), 40 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

/** Point in triangle, grown by `pad` (half the 3-unit stroke) so edges match the SVG. */
function inTriangle([px, py], pts, pad = 1.5) {
  for (let i = 0; i < 3; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % 3];
    const [cx, cy] = pts[(i + 2) % 3];
    const nx = by - ay, ny = ax - bx;
    const len = Math.hypot(nx, ny);
    const side = Math.sign(nx * (cx - ax) + ny * (cy - ay));
    if (side * (nx * (px - ax) + ny * (py - ay)) / len < -pad) return false;
  }
  return true;
}

function render(size) {
  const ss = 4;
  const px = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = ((x + (sx + 0.5) / ss) / size) * 40;
          const v = ((y + (sy + 0.5) / ss) / size) * 40;
          if (!inRoundedRect(u, v)) continue;
          let color = [255, 255, 255];
          for (const s of SHAPES) if (inTriangle([u, v], s.pts)) color = s.color; // later shapes paint over earlier ones
          r += color[0]; g += color[1]; b += color[2]; a += 1;
        }
      }
      const n = ss * ss, i = (y * size + x) * 4;
      if (a) { px[i] = Math.round(r / a); px[i + 1] = Math.round(g / a); px[i + 2] = Math.round(b / a); }
      px[i + 3] = Math.round((a / n) * 255);
    }
  }
  return png(size, px);
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

for (const size of [16, 32, 48, 128]) writeFileSync(join(out, `icon${size}.png`), render(size));
console.log('icons written to', out);
