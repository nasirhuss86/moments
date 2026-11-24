// Builds the MV3 extension into extension/dist with the project's own Vite.
//   node extension/build.mjs            production build (API: VITE_EXT_API_BASE or the default below)
//   node extension/build.mjs --watch    rebuild on change
//   node extension/build.mjs --zip      production build + zip (no source maps)
//   node extension/build.mjs --zip --publish dist/downloads
//                                       also copies the zip + extension.json (version, size, sha256) there,
//                                       so the website serves the download (see src/pages/GetExtension.tsx)
// Each entry is built separately because MV3 needs a module service worker and (later) classic content scripts.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const watch = process.argv.includes('--watch');
const zip = process.argv.includes('--zip');
const publishAt = process.argv.indexOf('--publish');
const publishDir = publishAt > 0 ? resolve(process.argv[publishAt + 1] ?? '') : null;
if (publishDir && !zip) throw new Error('--publish needs --zip.');
const apiBase = (process.env.VITE_EXT_API_BASE || 'https://moments.moments-cloud-storage.workers.dev').replace(/\/$/, '');
const apiOrigin = new URL(apiBase).origin;
// Website origins the extension may pick a sign-in up from (see src/background/web.ts). The API origin
// serves the website too; production also has the Azure-hosted site. Override: VITE_EXT_WEB_ORIGINS=a,b
const webOrigins = [...new Set((process.env.VITE_EXT_WEB_ORIGINS || (process.env.VITE_EXT_API_BASE ? apiOrigin : `${apiOrigin},https://moments-cloud.eastus.cloudapp.azure.com`))
  .split(',').map((s) => s.trim()).filter(Boolean).map((s) => new URL(s).origin))];
const define = { 'import.meta.env.VITE_EXT_API_BASE': JSON.stringify(apiBase), 'import.meta.env.VITE_EXT_WEB_ORIGINS': JSON.stringify(webOrigins.join(',')) };
const shared = { configFile: false, root, define, logLevel: 'warn', build: { sourcemap: !zip && 'inline', minify: zip, emptyOutDir: false, outDir: dist, watch: watch ? {} : null } };

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// Manifest: the API origin and the Moments website origins are the only hosts it may reach by default.
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
manifest.host_permissions = [...new Set([...manifest.host_permissions.map((h) => h.replace('__API_ORIGIN__', apiOrigin)), ...webOrigins.map((o) => `${o}/*`)])];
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
  // Pure-JS zip (fflate), so it builds the same on Windows, macOS and the Linux deploy image.
  const { zipSync } = await import('fflate');
  const files = {};
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      // Files at the zip root: Windows "Extract all" and macOS both unpack into a folder named after the zip,
      // which is then exactly the folder to pick in "Load unpacked" (manifest.json at its top).
      else files[relative(dist, full).replaceAll('\\', '/')] = [readFileSync(full), { mtime: new Date('2026-01-01T00:00:00Z') }];
    }
  };
  walk(dist);
  const bytes = zipSync(files, { level: 9 });
  const target = join(root, `moments-extension-${manifest.version}.zip`);
  writeFileSync(target, bytes);
  console.log('zip:', target);
  if (publishDir) {
    mkdirSync(publishDir, { recursive: true });
    writeFileSync(join(publishDir, 'moments-extension.zip'), bytes);
    const info = { version: manifest.version, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), minimumChrome: manifest.minimum_chrome_version, builtAt: new Date().toISOString() };
    writeFileSync(join(publishDir, 'extension.json'), JSON.stringify(info, null, 2));
    console.log('published:', publishDir, info.version, info.size, 'bytes');
  }
}
console.log(`extension built for ${apiOrigin} → ${dist}`);
