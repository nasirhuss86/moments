// End-to-end: install the way someone without the code does. Build the zip the website publishes,
// unzip it, "Load unpacked" from that folder, and check the popup works and shows "Update available"
// once the site publishes a newer version.
//   node extension/e2e/install.e2e.mjs        (builds its own copy; no API needed)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { launch } from './cdp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'moments-install-'));
const site = join(work, 'site');
let published = '0.0.0';

// A stand-in for the website: /downloads/* from the build, extension.json with a version we control.
const server = createServer((req, res) => {
  if (req.url?.startsWith('/downloads/extension.json')) {
    const info = JSON.parse(readFileSync(join(site, 'downloads', 'extension.json'), 'utf8'));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ...info, version: published }));
  } else { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

try {
  execFileSync(process.execPath, [join(here, '..', 'build.mjs'), '--zip', '--publish', join(site, 'downloads')], { env: { ...process.env, VITE_EXT_API_BASE: origin, EXT_TEST_GRANT_ALL_SITES: '' }, stdio: 'pipe' });
  const info = JSON.parse(readFileSync(join(site, 'downloads', 'extension.json'), 'utf8'));
  const zip = readFileSync(join(site, 'downloads', 'moments-extension.zip'));
  assert.equal(zip.length, info.size);
  const manifest = JSON.parse(readFileSync(join(here, '..', 'manifest.json'), 'utf8'));
  assert.equal(info.version, manifest.version);

  // "Extract all": the manifest must sit at the top of the folder people pick in Load unpacked.
  const files = unzipSync(zip);
  assert.ok(files['manifest.json'], 'manifest.json at the zip root');
  assert.ok(!Object.keys(files).some((f) => f.endsWith('.map')), 'no source maps shipped');
  const unpacked = join(work, 'moments-extension');
  for (const [name, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(unpacked, name)), { recursive: true });
    writeFileSync(join(unpacked, name), bytes);
  }
  const shipped = JSON.parse(Buffer.from(files['manifest.json']).toString());
  assert.deepEqual(shipped.host_permissions, [`${origin}/*`], 'only the Moments origin by default');

  const browser = await launch({ headless: process.env.HEADED !== '1' });
  try {
    const id = await browser.loadExtension(unpacked);
    const popup = await browser.open(`chrome-extension://${id}/popup.html`);
    await popup.waitFor(`!!document.querySelector('input[aria-label="Username"]')`, 'sign-in form');

    // Same version on the site: no banner.
    published = info.version;
    await popup.eval(`chrome.storage.local.remove('updateCheck').then(() => true)`);
    await popup.navigate(`chrome-extension://${id}/popup.html`);
    await popup.waitFor(`!!document.querySelector('input[aria-label="Username"]')`, 'sign-in form');
    await popup.waitFor(`chrome.storage.local.get('updateCheck').then((s) => !!s.updateCheck)`, 'update checked');
    assert.equal(await popup.eval(`document.body.textContent.includes('Update available')`), false, 'no banner when up to date');

    // A newer version published: the banner links to the download page.
    published = '99.1.0';
    await popup.eval(`chrome.storage.local.remove('updateCheck').then(() => true)`);
    await popup.navigate(`chrome-extension://${id}/popup.html`);
    await popup.waitFor(`document.body.textContent.includes('Update available: v99.1.0')`, 'update banner');
    assert.equal(await popup.eval(`[...document.querySelectorAll('a')].find((a) => a.textContent.includes('Update available')).href`), `${origin}/extension`);

    // Cached for six hours: no fetch on every popup open.
    published = '99.2.0';
    await popup.navigate(`chrome-extension://${id}/popup.html`);
    await popup.waitFor(`document.body.textContent.includes('Update available: v99.1.0')`, 'cached result');
  } finally {
    await browser.close();
  }
  console.log(`Extension install E2E passed: published zip (${info.size} bytes, v${info.version}) unzips to a Load-unpacked folder, popup runs, update banner appears only for a newer version and links to the download page.`);
} finally {
  server.close();
  rmSync(work, { recursive: true, force: true });
}
