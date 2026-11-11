// Cuts a 3×2 icon sheet into the six feature icons used on the landing page.
//   npm run landing:icons -- path/to/icon-sheet.png
// Order (left→right, top→bottom): places, duplicates, favourites / trash, api, publish.
// Writes public/landing/feature-<name>.webp (256px, transparency kept, ~10–20 KB each).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const ORDER = ['places', 'duplicates', 'favourites', 'trash', 'api', 'publish'];
const COLS = 3;
const ROWS = 2;
const sheet = process.argv[2];

if (!sheet || !existsSync(sheet)) {
  console.error('Usage: npm run landing:icons -- <icon-sheet.png>\nExpected a 3×2 grid in this order: ' + ORDER.join(', '));
  process.exit(1);
}

const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,pix_fmt', '-of', 'csv=p=0', sheet], { encoding: 'utf8' });
if (probe.error) {
  console.error('ffprobe not found on PATH. Install FFmpeg (winget install Gyan.FFmpeg) and try again.');
  process.exit(1);
}
const [w, h, pixFmt] = probe.stdout.trim().split(',');
const cw = Math.floor(Number(w) / COLS);
const ch = Math.floor(Number(h) / ROWS);
if (!/a/.test(pixFmt)) console.warn(`! The sheet has no transparency (${pixFmt}). Remove the background first, or the icons will sit on a solid box.`);

const out = join(process.cwd(), 'public', 'landing');
mkdirSync(out, { recursive: true });
ORDER.forEach((name, i) => {
  const x = (i % COLS) * cw;
  const y = Math.floor(i / COLS) * ch;
  const file = join(out, `feature-${name}.webp`);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', sheet, '-vf', `crop=${cw}:${ch}:${x}:${y},scale='min(256,iw)':-1:flags=lanczos,format=yuva420p`, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '88', file], { stdio: 'inherit' });
  console.log(r.status === 0 ? `✓ feature-${name}.webp` : `✗ feature-${name}.webp failed`);
});
