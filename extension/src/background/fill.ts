/**
 * Password fill, generate, save and update (Phase 7.1).
 *
 * Trust model:
 * - The page's origin always comes from Chrome (`sender.origin` / `sender.url` / `sender.tab.url`),
 *   never from a message body.
 * - Content scripts never see the entry list. The in-page menu is an extension-origin iframe that
 *   talks to this worker directly, identified by a one-time nonce bound to one tab and frame.
 * - A fill sends exactly one username/password to exactly one frame, after a user gesture, and only
 *   for an entry whose saved URL matches that frame. Cross-origin iframes and http pages need an
 *   explicit "fill anyway".
 * - Captured logins wait here (memory only, 5 minutes) until the user saves or dismisses them.
 */
import { b64u, randomBytes } from '../../../src/services/vault';
import { createSecretEnvelope, generatePassword, updateSecretCiphertext, type SecretEntry } from '../../../src/services/secrets';
import { api } from './api';
import { invalidateIndex, isUnlocked, matchesFor, openEntry, secureKey, state, summaries, type IndexEntry } from './vault';
import { codeFor, codesAllowed, copyFromBackground, getSettings } from './totp';
import { breaches, forgetGuard, lookalikeFor, wrongSite } from './guard';
import { parseWebUrl, registrableDomain, siteLabel } from '../shared/match';
import type { ContentRequest, FormKindWire, InlineMenu, InlineRequest, SaveInfo, ToContent, WarnInfo } from '../shared/protocol';
import { frameOf as sharedFrameOf, warningFor, type Frame } from '../shared/frames';

const MENU_TTL = 2 * 60_000;
/** How long a submitted login waits for "Save" (held in memory only). Long enough to finish signing up. */
const CAPTURE_TTL = 30 * 60_000;
/** Shown by a prompt whose save is no longer pending; the prompt then closes itself. */
export const PROMPT_GONE = 'This prompt timed out. Submit the form again to save it.';

interface MenuSession extends Frame { nonce: string; fieldId: string; formKind: FormKindWire; formOrigin: string | null; expires: number }
interface Warning { nonce: string; tabId: number; url: URL; info: WarnInfo; entryId: string | null; expires: number }
const warnings = new Map<string, Warning>();
/** Lookalike warnings already shown this session, per tab and site (memory only). */
const lookalikeShown = new Set<string>();
const WARN_HEIGHT = 132;
interface Capture { nonce: string; tabId: number; url: URL; username: string; password: string; mode: 'save' | 'update' | 'unlock'; signedIn: boolean; entryId: string | null; expires: number }

const menus = new Map<string, MenuSession>();
const captures = new Map<number, Capture>(); // by tab

// Pending save prompts survive the service worker being put to sleep: they're mirrored in
// chrome.storage.session (memory only, extension pages only, wiped when the browser closes).
type StoredCapture = Omit<Capture, 'url'> & { url: string };
let restored: Promise<void> | null = null;
function restoreCaptures() {
  restored ??= chrome.storage.session.get('captures').then(({ captures: v }) => {
    for (const c of (Array.isArray(v) ? v : []) as StoredCapture[]) {
      if (c.expires > Date.now() && !captures.has(c.tabId)) captures.set(c.tabId, { ...c, url: new URL(c.url) });
    }
  }, () => {});
  return restored;
}
function persistCaptures() {
  const live = [...captures.values()].filter((c) => c.expires > Date.now()).map((c) => ({ ...c, url: c.url.href }));
  void chrome.storage.session.set({ captures: live }).catch(() => {});
}
function setCapture(c: Capture) { captures.set(c.tabId, c); persistCaptures(); }
function dropCapture(tabId: number) { if (captures.delete(tabId)) persistCaptures(); }
const nonce = () => b64u(randomBytes(24));
const frameOf = (sender: chrome.runtime.MessageSender) => sharedFrameOf(sender, chrome.runtime.id);

const send = (tabId: number, frameId: number, msg: ToContent) => chrome.tabs.sendMessage(tabId, msg, { frameId });

async function neverSites(): Promise<string[]> {
  const { neverSites: v } = await chrome.storage.local.get('neverSites');
  return Array.isArray(v) ? (v as string[]) : [];
}

// --- Content script messages ---------------------------------------------------------------------

export async function handleContent(msg: ContentRequest, sender: chrome.runtime.MessageSender): Promise<unknown> {
  const f = frameOf(sender);
  if (!f) return { error: 'not a web page' };
  await restoreCaptures();
  switch (msg.type) {
    case 'page.ready': {
      if (f.frameId !== 0) return {};
      const c = captures.get(f.tabId);
      if (c && c.expires > Date.now() && registrableDomain(c.url.hostname) === registrableDomain(f.url.hostname)) return { saveBar: { nonce: c.nonce, height: barHeight(c.mode) } };
      // A warning raised on the previous page (the form navigated here) follows to this page.
      const pendingWarning = [...warnings.values()].find((w) => w.tabId === f.tabId && w.expires > Date.now() && registrableDomain(w.url.hostname) === registrableDomain(f.url.hostname));
      if (pendingWarning) return { warnBar: { nonce: pendingWarning.nonce, height: WARN_HEIGHT } };
      // Before you type anything: does this site imitate one you have a login for?
      if (!(await isUnlocked())) return {};
      const site = registrableDomain(f.url.hostname);
      const seenKey = `${f.tabId}|${site}`;
      if (lookalikeShown.has(seenKey)) return {};
      const savedFor = await lookalikeFor(f.url).catch(() => null);
      if (!savedFor) return {};
      lookalikeShown.add(seenKey);
      const w = addWarning(f.tabId, f.url, { kind: 'lookalike', site, savedFor, entryName: null }, null);
      return { warnBar: { nonce: w.nonce, height: WARN_HEIGHT } };
    }
    case 'menu.open': {
      for (const [k, m] of menus) if (m.expires < Date.now() || (m.tabId === f.tabId && m.frameId === f.frameId)) menus.delete(k);
      const n = nonce();
      menus.set(n, { ...f, nonce: n, fieldId: msg.fieldId, formKind: msg.formKind, formOrigin: msg.formOrigin, expires: Date.now() + MENU_TTL });
      let rows = 1;
      if (await isUnlocked()) {
        const list = await matchesFor(f.url).catch(() => []);
        rows = Math.max(1, Math.min(5, (msg.formKind === 'otp' ? list.filter((e) => e.hasTotp) : list).length));
      }
      const generate = msg.formKind === 'signup' || msg.formKind === 'change' ? 52 : 0;
      const warn = warningFor(f, msg.formOrigin) ? 64 : 0;
      return { nonce: n, height: Math.min(380, 52 + rows * 54 + generate + warn + 8) };
    }
    case 'capture.submit': {
      if ((await neverSites()).includes(f.url.origin)) return {};
      const username = msg.username.trim();
      if (!(await isUnlocked())) {
        // Like a browser password manager: still ask. Unlocking (or signing in) turns this into a normal save prompt.
        const signedIn = (await state()).status === 'locked';
        const c: Capture = { nonce: nonce(), tabId: f.tabId, url: f.url, username, password: msg.password, mode: 'unlock', signedIn, entryId: null, expires: Date.now() + CAPTURE_TTL };
        setCapture(c);
        void send(f.tabId, 0, { type: 'savebar.show', nonce: c.nonce, height: barHeight(c.mode) }).catch(() => {});
        return {};
      }
      await offerSave(f.tabId, f.url, username, msg.password);
      return {};
    }
  }
}

/** The save bar has name/match inputs; the update and unlock bars don't. */
const barHeight = (mode: Capture['mode']) => (mode === 'save' ? 214 : 128);

/** Decides what to offer for a submitted login (needs the vault unlocked) and shows the bar. */
async function offerSave(tabId: number, url: URL, username: string, password: string) {
  const shown = captures.get(tabId)?.nonce; // e.g. the "unlock to save" bar this replaces
  const closeShown = () => { if (shown) void send(tabId, 0, { type: 'savebar.close', nonce: shown }).catch(() => {}); };
  // A saved password typed on a site it isn't saved for: warn instead of offering to save it.
  const hit = await wrongSite(password, url).catch(() => null);
  if (hit) {
    dropCapture(tabId);
    closeShown();
    const w = addWarning(tabId, url, { kind: 'wrong-site', site: registrableDomain(url.hostname), savedFor: hit.savedFor, entryName: hit.entryName }, hit.entryId);
    void send(tabId, 0, { type: 'warnbar.show', nonce: w.nonce, height: WARN_HEIGHT }).catch(() => {});
    return;
  }
  const matches = await matchesFor(url);
  const same = matches.find((e) => e.usernames.some((u) => u.toLowerCase() === username.toLowerCase()));
  let mode: Capture['mode'] = 'save';
  if (same) {
    const { entry } = await openEntry(same.id);
    if (entry.type === 'login' && entry.password === password) {
      // Already saved exactly like this.
      dropCapture(tabId);
      closeShown();
      return;
    }
    mode = 'update';
  }
  const c: Capture = { nonce: nonce(), tabId, url, username, password, mode, signedIn: true, entryId: same?.id ?? null, expires: Date.now() + CAPTURE_TTL };
  setCapture(c);
  // Shown in the top frame; if the submit navigates away, the next page asks for it (page.ready).
  void send(tabId, 0, { type: 'savebar.show', nonce: c.nonce, height: barHeight(c.mode) }).catch(() => {});
}

/** After unlocking or signing in: turn "unlock to save" prompts into real save/update prompts. */
export async function resumeCaptures() {
  await restoreCaptures();
  if (!(await isUnlocked())) return;
  for (const c of [...captures.values()]) {
    if (c.mode !== 'unlock') continue;
    dropCapture(c.tabId);
    if (c.expires < Date.now()) continue;
    // Only if the tab is still on that site.
    const tab = await chrome.tabs.get(c.tabId).catch(() => null);
    const here = tab?.url ? parseWebUrl(tab.url) : null;
    if (!here || registrableDomain(here.hostname) !== registrableDomain(c.url.hostname)) continue;
    await offerSave(c.tabId, c.url, c.username, c.password).catch(() => {});
  }
}

// --- In-page UI messages (extension-origin iframe) -----------------------------------------------

function menuFor(msg: InlineRequest, sender: chrome.runtime.MessageSender) {
  const m = menus.get(msg.nonce);
  if (!m || m.expires < Date.now() || sender.tab?.id !== m.tabId) throw new Error('This menu expired. Click the Moments icon again.');
  return m;
}

function captureFor(msg: InlineRequest, sender: chrome.runtime.MessageSender) {
  const c = [...captures.values()].find((x) => x.nonce === msg.nonce);
  if (!c || c.expires < Date.now() || sender.tab?.id !== c.tabId) {
    // Say why, then take the stale prompt away (only if that tab still shows this exact prompt).
    const tabId = sender.tab?.id;
    if (tabId !== undefined) setTimeout(() => void send(tabId, 0, { type: 'savebar.close', nonce: msg.nonce }).catch(() => {}), 2500);
    throw new Error(PROMPT_GONE);
  }
  return c;
}

export async function handleInline(msg: InlineRequest, sender: chrome.runtime.MessageSender): Promise<unknown> {
  await restoreCaptures();
  switch (msg.type) {
    case 'inline.menu': {
      const m = menuFor(msg, sender);
      if (!(await isUnlocked())) return { locked: true } satisfies InlineMenu;
      const list = (await matchesFor(m.url)).filter((e) => m.formKind !== 'otp' || e.hasTotp);
      return { locked: false, site: registrableDomain(m.url.hostname), formKind: m.formKind, entries: summaries(list), warning: warningFor(m, m.formOrigin) } satisfies InlineMenu;
    }
    case 'inline.fill': {
      const m = menuFor(msg, sender);
      if (warningFor(m, m.formOrigin) && !msg.force) throw new Error('Confirm filling into this frame first.');
      const index = (await matchesFor(m.url)).find((e) => e.id === msg.entryId);
      if (!index) throw new Error('That login isn’t saved for this site.');
      const { entry } = await openEntry(index.id);
      if (entry.type !== 'login') throw new Error('Not a login');
      menus.delete(m.nonce);
      await send(m.tabId, m.frameId, { type: 'fill.credentials', fieldId: m.fieldId, username: entry.usernames[0] ?? '', password: entry.password });
      await send(m.tabId, m.frameId, { type: 'menu.close' }).catch(() => {});
      // Ready for the 2FA step: copy this login's current code (setting, on by default).
      if (entry.totpSecret && (await getSettings()).autoCopyCode && (await codesAllowed())) {
        const code = await codeFor(index.id).catch(() => null);
        if (code) await copyFromBackground(code).catch(() => {});
      }
      return { ok: true };
    }
    case 'inline.fillOtp': {
      const m = menuFor(msg, sender);
      if (warningFor(m, m.formOrigin) && !msg.force) throw new Error('Confirm filling into this frame first.');
      if (!(await codesAllowed())) throw new Error('Open Moments and confirm your password to use codes.');
      const index = (await matchesFor(m.url)).find((e) => e.id === msg.entryId && e.hasTotp);
      if (!index) throw new Error('No code saved for this site.');
      const code = await codeFor(index.id);
      if (!code) throw new Error('No code saved for this login.');
      menus.delete(m.nonce);
      await send(m.tabId, m.frameId, { type: 'fill.otp', fieldId: m.fieldId, code });
      await send(m.tabId, m.frameId, { type: 'menu.close' }).catch(() => {});
      return { ok: true };
    }
    case 'inline.generate': {
      const m = menuFor(msg, sender);
      if (warningFor(m, m.formOrigin) && !msg.force) throw new Error('Confirm filling into this frame first.');
      const password = generatePassword({ length: 20, lowercase: true, uppercase: true, numbers: true, symbols: true });
      menus.delete(m.nonce);
      const reply = (await send(m.tabId, m.frameId, { type: 'fill.generated', fieldId: m.fieldId, password })) as { username?: string } | undefined;
      await send(m.tabId, m.frameId, { type: 'menu.close' }).catch(() => {});
      // Offer to save straight away, so the password isn't lost if the sign-up fails.
      const username = typeof reply?.username === 'string' ? reply.username.slice(0, 256) : '';
      const existing = (await matchesFor(m.url)).find((e) => username && e.usernames.some((u) => u.toLowerCase() === username.toLowerCase()));
      const c: Capture = { nonce: nonce(), tabId: m.tabId, url: m.url, username, password, mode: existing ? 'update' : 'save', signedIn: true, entryId: existing?.id ?? null, expires: Date.now() + CAPTURE_TTL };
      setCapture(c);
      await send(m.tabId, 0, { type: 'savebar.show', nonce: c.nonce, height: barHeight(c.mode) }).catch(() => {});
      return { ok: true };
    }
    case 'inline.resize': {
      // Only the frame that owns this prompt, in the tab that shows it, can resize it.
      const tabId = sender.tab?.id;
      const m = menus.get(msg.nonce);
      const c = [...captures.values()].find((x) => x.nonce === msg.nonce);
      const w = warnings.get(msg.nonce);
      const owner = m?.tabId === tabId ? m : c?.tabId === tabId ? c : w?.tabId === tabId ? w : null;
      if (!owner || tabId === undefined) throw new Error('This prompt expired.');
      await send(tabId, m === owner ? m.frameId : 0, { type: 'frame.resize', nonce: msg.nonce, height: msg.height }).catch(() => {});
      return { ok: true };
    }
    case 'inline.close': {
      const m = menus.get(msg.nonce);
      if (m && sender.tab?.id === m.tabId) { menus.delete(msg.nonce); await send(m.tabId, m.frameId, { type: 'menu.close' }).catch(() => {}); }
      return { ok: true };
    }
    case 'inline.save.info': {
      const c = captureFor(msg, sender);
      const site = registrableDomain(c.url.hostname);
      // Breach check: only a 5-character SHA-1 prefix leaves the browser (null if the service is unreachable).
      const siteName = siteLabel(c.url.hostname);
      return { mode: c.mode, signedIn: c.signedIn, site, siteName, origin: c.url.origin, username: c.username, suggestedName: siteName, breaches: await breaches(c.password) } satisfies SaveInfo;
    }
    case 'inline.save.decide': {
      const c = captureFor(msg, sender);
      if (msg.action === 'unlock') {
        // Open the toolbar popup to unlock / sign in; the prompt stays and updates once unlocked.
        await chrome.action.openPopup().catch(() => chrome.windows.create({ url: chrome.runtime.getURL('popup.html'), type: 'popup', width: 380, height: 640 }));
        return { ok: true };
      }
      if (c.mode === 'unlock' && (msg.action === 'save' || msg.action === 'update')) throw new Error('Unlock Moments first.');
      // Close the bar only once the decision is carried out; a failed save stays visible with its error.
      const finish = (delay: number) => {
        dropCapture(c.tabId);
        setTimeout(() => void send(c.tabId, 0, { type: 'savebar.close', nonce: c.nonce }).catch(() => {}), delay);
        return { ok: true };
      };
      if (msg.action === 'dismiss') return finish(0);
      if (msg.action === 'never') {
        const list = await neverSites();
        if (!list.includes(c.url.origin)) await chrome.storage.local.set({ neverSites: [...list, c.url.origin].slice(-500) });
        return finish(0);
      }
      const key = await secureKey();
      if (msg.action === 'update' && c.entryId) {
        const { record, entry } = await openEntry(c.entryId);
        if (entry.type !== 'login') throw new Error('Not a login');
        const next: SecretEntry = { ...entry, password: c.password };
        const encData = await updateSecretCiphertext(record.id, next, record.wrappedKey, key);
        await api(`/secrets/${encodeURIComponent(record.id)}`, { method: 'PATCH', body: { revision: record.revision, encData } });
      } else {
        const id = `s_${b64u(randomBytes(18))}`;
        const url = msg.matchRule === 'exact' ? `${c.url.origin}${c.url.pathname}` : c.url.origin;
        const entry: SecretEntry = {
          type: 'login', name: msg.name.trim() || registrableDomain(c.url.hostname), folder: '', tags: [], favorite: false, notes: '',
          usernames: c.username ? [c.username] : [], password: c.password, urls: [{ url, matchRule: msg.matchRule }],
          totpSecret: '', totpAlgorithm: 'SHA1', totpDigits: 6, totpPeriod: 30, customFields: [],
        };
        await api('/secrets', { body: { id, ...(await createSecretEnvelope(id, entry, key)) } });
      }
      invalidateIndex();
      forgetGuard();
      return finish(1500);
    }
  }
}

// --- Popup / keyboard shortcut fill on the active tab (activeTab) -------------------------------

export async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id && tab.url ? { id: tab.id, url: parseWebUrl(tab.url) } : null;
}

export async function tabMatches() {
  const tab = await activeTab();
  if (!tab?.url) return { site: '', matches: [] as IndexEntry[] };
  return { site: registrableDomain(tab.url.hostname), matches: await matchesFor(tab.url) };
}

/** Fills the top frame of the active tab with one entry. Injects the content script if needed (activeTab). */
export async function fillActiveTab(entryId?: string) {
  const tab = await activeTab();
  if (!tab?.url) throw new Error('This page can’t be filled.');
  const list = await matchesFor(tab.url);
  const chosen = entryId ? list.find((e) => e.id === entryId) : list[0];
  if (!chosen) throw new Error(entryId ? 'That login isn’t saved for this site.' : 'No saved login for this site.');
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }).catch(() => {});
  const { entry } = await openEntry(chosen.id);
  if (entry.type !== 'login') throw new Error('Not a login');
  // The content script re-checks nothing about identity; Chrome delivers this to frame 0 of that tab only.
  await send(tab.id, 0, { type: 'fill.credentials', fieldId: 'auto', username: entry.usernames[0] ?? '', password: entry.password });
}

// --- "Show Moments on every site" (optional <all_urls>) ---------------------------------------------

export async function syncContentScripts() {
  const granted = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: ['moments-fields'] });
  if (granted && !existing.length) {
    await chrome.scripting.registerContentScripts([{ id: 'moments-fields', js: ['content.js'], matches: ['http://*/*', 'https://*/*'], allFrames: true, runAt: 'document_idle', persistAcrossSessions: true }]);
  } else if (!granted && existing.length) {
    await chrome.scripting.unregisterContentScripts({ ids: ['moments-fields'] });
  }
  return granted;
}

/** Drops captured logins, menus, warnings and the hashed-password set (on lock). */
export function forgetPending() {
  menus.clear();
  captures.clear();
  persistCaptures();
  warnings.clear();
  lookalikeShown.clear();
  forgetGuard();
}

function addWarning(tabId: number, url: URL, info: WarnInfo, entryId: string | null): Warning {
  for (const [k, w] of warnings) if (w.expires < Date.now() || w.tabId === tabId) warnings.delete(k);
  const w: Warning = { nonce: nonce(), tabId, url, info, entryId, expires: Date.now() + CAPTURE_TTL };
  warnings.set(w.nonce, w);
  return w;
}

function warningByNonce(msg: InlineRequest, sender: chrome.runtime.MessageSender) {
  const w = warnings.get(msg.nonce);
  if (!w || w.expires < Date.now() || sender.tab?.id !== w.tabId) throw new Error('This warning expired.');
  return w;
}

export async function handleWarning(msg: Extract<InlineRequest, { type: 'inline.warn.info' | 'inline.warn.decide' }>, sender: chrome.runtime.MessageSender) {
  const w = warningByNonce(msg, sender);
  if (msg.type === 'inline.warn.info') return w.info;
  warnings.delete(w.nonce);
  void send(w.tabId, 0, { type: 'warnbar.close', nonce: w.nonce }).catch(() => {});
  if (msg.action === 'leave') {
    // Going "back" would often land on the same suspicious site (its login page), so leave it entirely.
    await chrome.tabs.update(w.tabId, { url: 'chrome://newtab/' }).catch(() => chrome.tabs.update(w.tabId, { url: 'about:blank' }));
  } else if (msg.action === 'trust' && w.info.kind === 'wrong-site' && w.entryId) {
    // "I trust this site": add this site to that login (whole-site rule), keeping a revision.
    const { record, entry } = await openEntry(w.entryId);
    if (entry.type !== 'login') throw new Error('Not a login');
    const next: SecretEntry = { ...entry, urls: [...entry.urls, { url: w.url.origin, matchRule: 'domain' }] };
    const encData = await updateSecretCiphertext(record.id, next, record.wrappedKey, await secureKey());
    await api(`/secrets/${encodeURIComponent(record.id)}`, { method: 'PATCH', body: { revision: record.revision, encData } });
    invalidateIndex();
    forgetGuard();
  }
  return { ok: true };
}
