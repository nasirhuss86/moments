// Converts GIFs into the formats the landing page uses (see docs/landing-media.md).
//   npm run landing:gif -- path/to/chapter-vault.gif [more.gif ...]
// Scene GIFs  → public/landing/<name>.mp4 (H.264 loop) + <name>.webp (first frame).
// Icon GIFs   → public/landing/<name>.webp (animated WebP, keeps transparency).
// The GIF itself is not copied, so it never ships with the site.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

const SLOTS = ['hero', 'chapter-sealed', 'chapter-vault', 'chapter-pull', 'chapter-share', 'security', 'final', 'card-albums', 'card-automations', 'card-sharing', 'card-vault', 'icon-albums', 'icon-automations', 'icon-sharing', 'icon-vault'];
const out = join(process.cwd(), 'public', 'landing');
const files = process.argv.slice(2);

if (!files.length) {
  console.error('Usage: npm run landing:gif -- <slot-name>.gif [...]\nSlot names: ' + SLOTS.join(', '));
  process.exit(1);
}
mkdirSync(out, { recursive: true });

const ffmpeg = (args) => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
  if (r.error) throw new Error('ffmpeg not found on PATH. Install it (winget install Gyan.FFmpeg) and try again.');
  if (r.status !== 0) throw new Error('ffmpeg failed');
};
const kb = (p) => `${Math.round(statSync(p).size / 1024)} KB`;

let failed = false;
for (const file of files) {
  const name = basename(file, extname(file));
  try {
    if (!existsSync(file)) throw new Error('file not found');
    if (!SLOTS.includes(name)) throw new Error(`"${name}" isn't a slot name. Rename the file to one of: ${SLOTS.join(', ')}`);
    if (name.startsWith('icon-')) {
      const webp = join(out, `${name}.webp`);
      ffmpeg(['-i', file, '-vf', 'scale=1024:1024:force_original_aspect_ratio=decrease', '-c:v', 'libwebp_anim', '-pix_fmt', 'yuva420p', '-loop', '0', '-quality', '82', webp]);
      console.log(`✓ ${name}: ${webp} (${kb(webp)})`);
    } else {
      const mp4 = join(out, `${name}.mp4`);
      const webp = join(out, `${name}.webp`);
      ffmpeg(['-i', file, '-an', '-vf', "scale='min(1920,iw)':-2:flags=lanczos,fps=30,pad=ceil(iw/2)*2:ceil(ih/2)*2", '-c:v', 'libx264', '-crf', '22', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
      ffmpeg(['-i', file, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '85', webp]);
      console.log(`✓ ${name}: ${mp4} (${kb(mp4)}) + poster ${webp} (${kb(webp)})`);
    }
  } catch (e) {
    failed = true;
    console.error(`✗ ${file}: ${e.message}`);
  }
}
process.exit(failed ? 1 : 0);
