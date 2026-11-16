/**
 * Offscreen "Save to Moments" worker: fetch → prepare (the web app's prepareFile: EXIF, thumbnail,
 * preview, fingerprint) → encrypt and upload (the shared upload core) → optional album add.
 * Runs here rather than in the service worker so big files and canvas work don't depend on the
 * worker staying alive. The server only ever receives ciphertext.
 */
import { prepareFile } from '../../../src/services/processing';
import { completeItem, registerItem, uploadItemParts, type UploadTransport } from '../../../src/services/uploadCore';
import { exportRaw, fromB64u, hmacB64, importAes, importHmac, wrapRaw } from '../../../src/services/vault';
import { fileName } from '../shared/saving';

interface Job { id: string; url: string; kind: 'url' | 'screenshot'; credentials: RequestCredentials; name: string; albumId: string | null }
interface Ctx { apiBase: string; token: string; vault: string; hash: string; albumKey: string | null }

const controllers = new Map<string, AbortController>();

function transport(ctx: Ctx): UploadTransport {
  const headers = (extra: Record<string, string> = {}) => ({ 'x-moments': '1', authorization: `Bearer ${ctx.token}`, ...extra });
  const check = async (res: Response) => {
    if (res.ok) return res;
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error || `Moments answered ${res.status}`);
  };
  return {
    json: async (method, path, body) => {
      const res = await check(await fetch(`${ctx.apiBase}/api${path}`, { method, credentials: 'omit', headers: headers(body === undefined ? {} : { 'content-type': 'application/json' }), body: body === undefined ? undefined : JSON.stringify(body) }));
      return res.json();
    },
    putPart: async (path, data, extra, signal) => {
      await check(await fetch(`${ctx.apiBase}/api${path}`, { method: 'PUT', credentials: 'omit', headers: headers(extra), body: data, signal }));
    },
  };
}

async function run(job: Job, ctx: Ctx) {
  let last = 0;
  const report = (status: string, extra: Record<string, unknown> = {}) => chrome.runtime.sendMessage({ target: 'background', type: 'save.progress', id: job.id, status, ...extra }).catch(() => {});
  const controller = new AbortController();
  controllers.set(job.id, controller);
  const { signal } = controller;
  try {
    await report('saving', { progress: 0 });
    let res: Response;
    try {
      res = await fetch(job.url, { credentials: job.credentials, signal, cache: 'no-store' });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new Error('Moments couldn’t fetch this file. Turn on “Show Moments on every site” in the popup, or use “Library, using my login on this site”.');
    }
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'The site refused. It may need your login: try “Library, using my login on this site”.' : `The site answered ${res.status}.`);
    const blob = await res.blob();
    if (!blob.size) throw new Error('The file was empty.');
    const type = blob.type || 'application/octet-stream';
    const file = new File([blob], fileName(job.name, type), { type, lastModified: Date.now() });

    // Same on-device processing as the web app. Guest mode returns the raw fingerprint digest,
    // which is keyed here with the hash key (no key store or IndexedDB involved).
    const prepared = await prepareFile(file, 'Saved from the web', { guest: true });
    const contentHash = await hmacB64(await importHmac(fromB64u(ctx.hash)), fromB64u(prepared.fingerprintDigest!));
    const prep = { ...prepared, contentHash };
    const t = transport(ctx);

    const { found } = await t.json<{ found: Record<string, string> }>('POST', '/items/check-hashes', { hashes: [contentHash] });
    if (found[contentHash]) { await report('duplicate', { progress: 1, error: 'Already in your library' }); return; }

    const item = await registerItem(t, prep, file.size, await importAes(fromB64u(ctx.vault), false));
    await uploadItemParts(t, item, prep, file, {
      signal,
      onProgress: (p) => { if (Date.now() - last > 300) { last = Date.now(); void report('saving', { progress: p }); } },
    });
    await completeItem(t, item.itemId);

    if (job.albumId && ctx.albumKey) {
      const raw = await exportRaw(item.key);
      try {
        const wrappedItemKey = await wrapRaw(raw, await importAes(fromB64u(ctx.albumKey), false));
        await t.json('POST', `/albums/${encodeURIComponent(job.albumId)}/items`, { items: [{ itemId: item.itemId, wrappedItemKey }] });
      } finally { raw.fill(0); }
    }
    await report('done', { progress: 1 });
  } catch (e) {
    await report((e as Error).name === 'AbortError' ? 'cancelled' : 'error', { error: (e as Error).name === 'AbortError' ? 'Cancelled' : (e as Error).message });
  } finally {
    controllers.delete(job.id);
  }
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id !== chrome.runtime.id || msg?.target !== 'offscreen') return;
  if (msg.type === 'save.run' && msg.job && msg.ctx) void run(msg.job as Job, msg.ctx as Ctx);
  if (msg.type === 'save.cancel' && typeof msg.id === 'string') controllers.get(msg.id)?.abort();
});
