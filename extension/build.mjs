// Builds the MV3 extension into extension/dist with the project's own Vite.
//   node extension/build.mjs            production build (API: VITE_EXT_API_BASE or the default below)
//   node extension/build.mjs --watch    rebuild on change
//   node extension/build.mjs --zip      production build + store-ready zip (no source maps)
// Each entry is built separately because MV3 needs a module service worker and (later) classic content scripts.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const watch = process.argv.includes('--watch');
const zip = process.argv.includes('--zip');
const apiBase = (process.env.VITE_EXT_API_BASE || 'https://moments.moments-cloud-storage.workers.dev').replace(/\/$/, '');
const apiOrigin = new URL(apiBase).origin;
const define = { 'import.meta.env.VITE_EXT_API_BASE': JSON.stringify(apiBase) };
const shared = { configFile: false, root, define, logLevel: 'warn', build: { sourcemap: !zip && 'inline', minify: zip, emptyOutDir: false, outDir: dist, watch: watch ? {} : null } };

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// Manifest: the API origin is the only host the extension may reach by default.
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
manifest.host_permissions = manifest.host_permissions.map((h) => h.replace('__API_ORIGIN__', apiOrigin));
// Tests only: grant "every site" at install, because automated tests can't click Chrome's permission prompt.
if (process.env.EXT_TEST_GRANT_ALL_SITES === '1') manifest.host_permissions.push('<all_urls>');
writeFileSync(join(dist, 'manifest.json'), JSON.stringify(manifest, null, 2));
cpSync(join(root, 'public'), dist, { recursive: true });

// Background service worker (ES module).
await build({ ...shared, build: { ...shared.build, lib: { entry: join(root, 'src/background/index.ts'), formats: ['es'], fileName: () => 'background.js' }, rollupOptions: { output: { codeSplitting: false } } } });

// Content script: a classic script (MV3 content scripts can't be ES modules).
await build({ ...shared, build: { ...shared.build, lib: { entry: join(root, 'src/content/index.ts'), formats: ['iife'], name: 'MomentsContent', fileName: () => 'content.js' }, rollupOptions: { output: { codeSplitting: false } } } });

// Extension pages: popup, in-page menu/save bar (inline), offscreen helper. React + the app's Tailwind theme.
await build({
  ...shared,
  plugins: [tailwindcss(), react()],
  base: './',
  build: { ...shared.build, rollupOptions: { input: { popup: join(root, 'popup.html'), inline: join(root, 'inline.html'), offscreen: join(root, 'offscreen.html'), unlock: join(root, 'unlock.html') } } },
});

if (zip) {
  const { execFileSync } = await import('node:child_process');
  const target = join(root, `moments-extension-${manifest.version}.zip`);
  rmSync(target, { force: true });
  if (process.platform === 'win32') execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${dist}\\*' -DestinationPath '${target}'`]);
  else execFileSync('zip', ['-r', '-q', target, '.'], { cwd: dist });
  console.log('zip:', target);
}
console.log(`extension built for ${apiOrigin} → ${dist}`);
