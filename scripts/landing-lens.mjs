// Turns a folder of photos and short videos into the tiles shown under the hero lens.
//   npm run landing:lens -- "C:\path\to\folder"   (or list individual files)
// Photos → public/landing/lens/NN.webp   (640px wide, ~40–90 KB each)
// Videos → public/landing/lens/NN.mp4    (640px wide, first 6 s, muted, ~0.3–1 MB) + NN.webp poster
// Writes public/landing/lens/manifest.json, which the hero reads. Re-running replaces the set.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const IMAGE = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.bmp', '.tif', '.tiff']);
const VIDEO = new Set(['.mp4', '.mov', '.webm', '.m4v', '.mkv']);
const MAX_ITEMS = 24;
const MAX_VIDEOS = 8;

const inputs = process.argv.slice(2);
if (!inputs.length) {
  console.error('Usage: npm run landing:lens -- <folder or files…>\nPhotos: jpg/png/webp/avif. Videos: mp4/mov/webm (first 6 s are used).');
  process.exit(1);
}

const files = inputs
  .flatMap((p) => {
    if (!existsSync(p)) {
      console.warn(`! not found: ${p}`);
      return [];
    }
    return statSync(p).isDirectory() ? readdirSync(p).sort().map((f) => join(p, f)) : [p];
  })
  .filter((f) => IMAGE.has(extname(f).toLowerCase()) || VIDEO.has(extname(f).toLowerCase()));

if (!files.length) {
  console.error('No photos or videos found.');
  process.exit(1);
}

const out = join(process.cwd(), 'public', 'landing', 'lens');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const ffmpeg = (args) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' }).status === 0;
const kb = (p) => `${Math.round(statSync(p).size / 1024)} KB`;
// Pixel size of the converted file, so the hero can give each tile its real aspect ratio
// (measured after conversion, so phone rotation metadata is already applied).
const size = (p) => {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', p], { encoding: 'utf8' });
  const [w, h] = (r.stdout || '').trim().split('x').map(Number);
  return w > 0 && h > 0 ? { w, h } : {};
};
const items = [];
let videos = 0;

for (const file of files) {
  if (items.length >= MAX_ITEMS) break;
  const n = String(items.length + 1).padStart(2, '0');
  const isVideo = VIDEO.has(extname(file).toLowerCase());
  if (isVideo && videos >= MAX_VIDEOS) {
    console.warn(`- skipped ${file} (max ${MAX_VIDEOS} videos)`);
    continue;
  }
  const poster = join(out, `${n}.webp`);
  if (isVideo) {
    const mp4 = join(out, `${n}.mp4`);
    const ok =
      ffmpeg(['-i', file, '-t', '6', '-an', '-vf', 'scale=640:-2:flags=lanczos,fps=30', '-c:v', 'libx264', '-crf', '28', '-maxrate', '1200k', '-bufsize', '2400k', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]) &&
      ffmpeg(['-i', file, '-frames:v', '1', '-vf', 'scale=640:-2:flags=lanczos', '-c:v', 'libwebp', '-quality', '78', poster]);
    if (!ok) {
      console.error(`✗ ${file}`);
      continue;
    }
    videos++;
    const dims = size(poster);
    items.push({ type: 'video', src: `/landing/lens/${n}.mp4`, poster: `/landing/lens/${n}.webp`, ...dims });
    console.log(`✓ ${n}.mp4 ${dims.w}×${dims.h} (${kb(mp4)}) + poster  ← ${file}`);
  } else {
    if (!ffmpeg(['-i', file, '-frames:v', '1', '-vf', 'scale=640:-2:flags=lanczos', '-c:v', 'libwebp', '-quality', '78', poster])) {
      console.error(`✗ ${file}`);
      continue;
    }
    const dims = size(poster);
    items.push({ type: 'image', src: `/landing/lens/${n}.webp`, ...dims });
    console.log(`✓ ${n}.webp ${dims.w}×${dims.h} (${kb(poster)})  ← ${file}`);
  }
}

writeFileSync(join(out, 'manifest.json'), JSON.stringify({ items }, null, 2));
console.log(`\n${items.length} tiles (${videos} video) → public/landing/lens/manifest.json`);
