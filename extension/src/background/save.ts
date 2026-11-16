/**
 * "Save to Moments" (Phase 7.3).
 *
 * Two paths, labelled honestly:
 * 1. End-to-end: anything the browser can fetch (images, direct videos, files, page screenshots) is
 *    fetched, processed, encrypted and uploaded in the offscreen document, with the web app's own
 *    prepareFile + upload core. The server only ever receives ciphertext.
 * 2. Download pipeline: pages only yt-dlp can resolve (YouTube, Instagram, TikTok…) become a job on
 *    the user's automation. The downloader sees that file while saving it, and the UI says so.
 */
import { b64u, unwrapKey, unwrapRaw, decryptJson } from '../../../src/services/vault';
import { API_BASE, api } from './api';
import { rawKeysForOffscreen, vaultKey } from './vault';
import type { SaveJob } from '../shared/protocol';
import { PIPELINE_SITES, cleanVideoUrl } from '../shared/saving';

const jobs = new Map<string, SaveJob>();
/** Album titles shown in the menu (memory only, cleared on lock). */
const menuAlbums = new Map<string, string>();
export const albumTitle = (id: string) => menuAlbums.get(id) ?? 'your album';
const MENU_ROOT = 'moments-save';
const PIPELINE = 'moments-pipeline';

// --- Albums (titles decrypted here, for the menu) -------------------------------------------------

interface AlbumRow { id: string; role: string; encMeta: string; wrappedAlbumKey: string }

async function writableAlbums(): Promise<{ id: string; title: string }[]> {
  const vault = await vaultKey();
  const { albums } = await api<{ albums: AlbumRow[] }>('/albums');
  const out: { id: string; title: string }[] = [];
  for (const a of albums.filter((x) => x.role === 'owner' || x.role === 'editor')) {
    try {
      const key = await unwrapKey(a.wrappedAlbumKey, vault, false);
      out.push({ id: a.id, title: (await decryptJson<{ title: string }>(key, a.encMeta)).title || 'Untitled album' });
    } catch { /* unreadable album: skip */ }
  }
  return out.slice(0, 12);
}

/** Rebuilds the right-click menu. Album names appear only while unlocked. */
export async function buildMenus(unlocked: boolean) {
  await chrome.contextMenus.removeAll();
  menuAlbums.clear();
  chrome.contextMenus.create({ id: MENU_ROOT, title: 'Save to Moments', contexts: ['image', 'video', 'link', 'page'] });
  if (!unlocked) {
    chrome.contextMenus.create({ id: 'save|locked', parentId: MENU_ROOT, title: 'Unlock Moments to save…', contexts: ['image', 'video', 'link', 'page'] });
  } else {
    chrome.contextMenus.create({ id: 'save|library', parentId: MENU_ROOT, title: 'Library', contexts: ['image', 'video', 'link', 'page'] });
    chrome.contextMenus.create({ id: 'save|library|login', parentId: MENU_ROOT, title: 'Library, using my login on this site', contexts: ['image', 'video', 'link'] });
    const albums = await writableAlbums().catch(() => []);
    if (albums.length) {
      chrome.contextMenus.create({ id: 'save|sep', parentId: MENU_ROOT, type: 'separator', contexts: ['image', 'video', 'link', 'page'] });
      for (const a of albums) menuAlbums.set(a.id, a.title);
      for (const a of albums) chrome.contextMenus.create({ id: `save|${a.id}`, parentId: MENU_ROOT, title: a.title.slice(0, 60), contexts: ['image', 'video', 'link', 'page'] });
    }
  }
  chrome.contextMenus.create({
    id: PIPELINE, title: 'Save this video with the Moments downloader', contexts: ['page', 'link', 'video'],
    documentUrlPatterns: PIPELINE_SITES.flatMap((d) => [`https://${d}/*`, `https://*.${d}/*`]),
  });
  chrome.contextMenus.create({ id: 'moments-scan-qr', title: 'Scan QR code for Moments authenticator', contexts: ['image', 'page'] });
}

// --- Jobs ------------------------------------------------------------------------------------------

function updateBadge() {
  const active = [...jobs.values()].filter((j) => j.status === 'queued' || j.status === 'saving').length;
  void chrome.action.setBadgeText({ text: active ? String(active) : '' });
  void chrome.action.setBadgeBackgroundColor({ color: '#4938f5' });
}

export const listJobs = () => [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);

function notify(id: string, title: string, message: string) {
  void chrome.notifications.create(id, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message, priority: 0 }).catch(() => {});
}

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: [chrome.offscreen.Reason.CLIPBOARD, chrome.offscreen.Reason.BLOBS],
    justification: 'Encrypt and upload files saved to Moments, make their thumbnails, and copy or clear 2FA codes.',
  });
}
export { ensureOffscreen };

/** Progress reports from the offscreen document. */
export function onSaveProgress(msg: { id: string; status: SaveJob['status']; progress?: number; error?: string }) {
  const job = jobs.get(msg.id);
  if (!job) return;
  job.status = msg.status;
  if (typeof msg.progress === 'number') job.progress = Math.max(0, Math.min(1, msg.progress));
  job.error = msg.error;
  updateBadge();
  if (msg.status === 'done') notify(`save-${job.id}`, 'Saved to Moments', `${job.title} → ${job.albumTitle}. Encrypted on this device before upload.`);
  if (msg.status === 'error') notify(`save-${job.id}`, 'Couldn’t save to Moments', `${job.title}: ${msg.error ?? 'Something went wrong'}`);
}


/** Starts an end-to-end save. `source` is a URL to fetch, or a page screenshot (data: URL). */
export async function startSave(input: { url: string; albumId: string | null; albumTitle: string; withLogin: boolean; title: string; kind: 'url' | 'screenshot' }) {
  if (input.url.startsWith('blob:')) throw new Error('This file only exists inside the page, so it can’t be fetched again.');
  const id = b64u(crypto.getRandomValues(new Uint8Array(9)));
  const job: SaveJob = { id, title: input.title, albumTitle: input.albumTitle, status: 'queued', progress: 0, path: 'e2e', createdAt: Date.now() };
  jobs.set(id, job);
  updateBadge();
  const { vault, hash, token } = await rawKeysForOffscreen();
  let albumKey: string | null = null;
  if (input.albumId) {
    const { albums } = await api<{ albums: AlbumRow[] }>('/albums');
    const row = albums.find((a) => a.id === input.albumId);
    if (!row) throw new Error('That album is no longer available.');
    albumKey = b64u(await unwrapRaw(row.wrappedAlbumKey, await vaultKey()));
  }
  await ensureOffscreen();
  await chrome.runtime.sendMessage({
    target: 'offscreen', type: 'save.run',
    job: { id, url: input.url, kind: input.kind, credentials: input.withLogin ? 'include' : 'omit', name: input.title, albumId: input.albumId },
    ctx: { apiBase: API_BASE, token, vault, hash, albumKey },
  });
  return job;
}

export async function cancelSave(id: string) {
  const job = jobs.get(id);
  if (!job || (job.status !== 'queued' && job.status !== 'saving')) return;
  if (await chrome.offscreen.hasDocument()) await chrome.runtime.sendMessage({ target: 'offscreen', type: 'save.cancel', id }).catch(() => {});
  job.status = 'cancelled';
  updateBadge();
}

// --- Page screenshots ------------------------------------------------------------------------------

/** A screenshot of the visible part of the page (activeTab from the menu click). */
export async function capturePage(windowId: number) {
  return chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
}

// --- Download pipeline -------------------------------------------------------------------------------

interface AutomationRow { id: string; name: string; enabled: boolean; apiKeyRevoked: boolean; config: { sourceType: string } }

export async function sendToPipeline(raw: string, title: string) {
  const url = cleanVideoUrl(raw);
  const { automations } = await api<{ automations: AutomationRow[] }>('/automations');
  const target = automations.find((a) => a.enabled && !a.apiKeyRevoked && a.config?.sourceType === 'yt-dlp');
  const id = b64u(crypto.getRandomValues(new Uint8Array(9)));
  if (!target) {
    notify(`pipeline-${id}`, 'Set up a Moments downloader first', 'Create an automation for websites, then try again. Opening Automations.');
    await chrome.tabs.create({ url: `${API_BASE}/automations` });
    throw new Error('No downloader automation yet');
  }
  await api(`/automations/${target.id}/jobs`, { body: { sourceUrl: url, jobName: title.slice(0, 100) || 'Saved from the browser', label: 'Browser extension' } });
  const job: SaveJob = { id, title: title.slice(0, 120), albumTitle: target.name, status: 'done', progress: 1, path: 'pipeline', createdAt: Date.now() };
  jobs.set(id, job);
  notify(`pipeline-${id}`, 'Sent to the Moments downloader', 'Fetched by the Moments downloader, then encrypted. The downloader sees this file while saving it.');
  return job;
}

export { titleFromUrl as titleFor, isPipelineSite } from '../shared/saving';
