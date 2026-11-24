/**
 * Moments extension service worker: holds the keys (see vault.ts), answers the popup, the in-page
 * menu (inline iframe) and the content script, and locks on idle, on system lock and on browser restart.
 */
import { parseContentRequest, parseInlineRequest, parsePopupRequest, type PopupResponse } from '../shared/protocol';
import { completeTwoFactor, enrollPrf, entries, lock, lockIfIdle, openEntry, prfStatus, removePrf, signIn, signOut, state, summaries, touch, unlock, unlockWithPrf } from './vault';
import { fillActiveTab, forgetPending, handleContent, handleInline, handleWarning, resumeCaptures, syncContentScripts, tabMatches } from './fill';
import { health } from './guard';
import { clearClipboard, codes, codesAllowed, forgetAuthenticator, getSettings, pasteAuthenticator, pendingAuthenticator, savePending, scanVisibleTab, setSettings, unlockCodes } from './totp';
import { pullGlass, watchGlass } from './glassSync';
import { autoConnect, connectFromWeb, isWebOrigin, webSession } from './web';
import { albumTitle, buildMenus, cancelSave, capturePage, isPipelineSite, listJobs, onSaveProgress, sendToPipeline, startSave, titleFor } from './save';

/** Keeps the right-click menu in step with lock state (album names only while unlocked). */
const syncMenus = async () => buildMenus((await state()).status === 'unlocked').catch(() => {});

const EXTENSION_ORIGIN = new URL(chrome.runtime.getURL('')).origin;

/** True for this extension's own pages (popup, inline menu iframe). Content scripts report the web page's URL. */
function fromExtensionPage(sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id || typeof sender.url !== 'string') return false;
  try {
    return new URL(sender.url).origin === EXTENSION_ORIGIN && (!sender.origin || sender.origin === EXTENSION_ORIGIN);
  } catch {
    return false;
  }
}

async function lockAll() {
  forgetPending();
  forgetAuthenticator();
  await lock();
  void syncMenus();
}

async function handlePopup(raw: unknown): Promise<PopupResponse> {
  const msg = parsePopupRequest(raw);
  if (!msg) return { ok: false, error: 'Bad request' };
  try {
    switch (msg.type) {
      case 'state.get': void pullGlass(); break;
      case 'auth.signIn': await signIn(msg.username, msg.password, msg.deviceName); void syncMenus(); void resumeCaptures(); void pullGlass(true); break;
      case 'auth.twoFactor': await completeTwoFactor(msg.code); void syncMenus(); void resumeCaptures(); void pullGlass(true); break;
      case 'vault.unlock': await unlock(msg.password); void syncMenus(); void resumeCaptures(); break;
      case 'vault.lock': await lockAll(); break;
      case 'auth.signOut': forgetPending(); await signOut(); void syncMenus(); break;
      case 'auth.web': {
        if ((await state()).status !== 'signedOut') break;
        if (await autoConnect()) { void syncMenus(); void pullGlass(true); return { ok: true, state: await state(), connected: true }; }
        const found = await webSession();
        return { ok: true, state: await state(), web: found ? { username: found.username } : null };
      }
      case 'auth.connect': {
        const found = await webSession();
        if (!found) throw new Error('You’re not signed in on the Moments website in this browser.');
        await connectFromWeb(found.origin); void syncMenus(); void pullGlass(true);
        return { ok: true, state: await state(), connected: true };
      }
      case 'saves.list': return { ok: true, state: await state(), saves: listJobs() };
      case 'prf.status': return { ok: true, state: await state(), prf: await prfStatus() };
      case 'prf.unlock': await unlockWithPrf(msg.output); void syncMenus(); void resumeCaptures(); break;
      case 'prf.remove': await removePrf(); return { ok: true, state: await state(), prf: await prfStatus() };
      case 'prf.enroll': {
        if ((await state()).status !== 'unlocked') throw new Error('Unlock Moments first.');
        await enrollPrf(msg.credentialId, msg.salt, msg.output);
        return { ok: true, state: await state(), prf: await prfStatus() };
      }
      case 'health.run': {
        const st = await state();
        if (st.status !== 'unlocked') return { ok: true, state: st };
        await touch();
        return { ok: true, state: st, health: await health(msg.breaches) };
      }
      case 'saves.cancel': await cancelSave(msg.id); return { ok: true, state: await state(), saves: listJobs() };
      case 'saves.start': {
        const st = await state();
        if (st.status !== 'unlocked') return { ok: true, state: st };
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const albumName = msg.albumId ? albumTitle(msg.albumId) : 'Library';
        if (msg.target === 'pipeline') {
          const url = msg.url ?? tab?.url ?? '';
          if (!isPipelineSite(url)) throw new Error('Open a video page on a supported site first.');
          await sendToPipeline(url, tab?.title ?? 'Video');
        } else if (msg.target === 'page') {
          if (tab?.windowId === undefined) throw new Error('No page to capture.');
          await startSave({ url: await capturePage(tab.windowId), albumId: msg.albumId, albumTitle: albumName, withLogin: false, title: `${(tab.title ?? 'Page').slice(0, 90)} (screenshot).png`, kind: 'screenshot' });
        } else {
          if (!msg.url) throw new Error('No file to save.');
          await startSave({ url: msg.url, albumId: msg.albumId, albumTitle: albumName, withLogin: false, title: titleFor(msg.url, 'Saved from the web'), kind: 'url' });
        }
        return { ok: true, state: st, saves: listJobs() };
      }
      case 'sites.sync': await syncContentScripts(); break;
      case 'clipboard.clearLater': await chrome.alarms.create('clipboard-clear', { delayInMinutes: 0.5 }); break;
      case 'settings.get': return { ok: true, state: await state(), settings: await getSettings() };
      case 'settings.set': return { ok: true, state: await state(), settings: await setSettings({ codesNeedPassword: msg.codesNeedPassword, autoCopyCode: msg.autoCopyCode }) };
      case 'entries.list':
      case 'tab.matches':
      case 'tab.fill':
      case 'entry.reveal':
      case 'totp.codes':
      case 'totp.unlock':
      case 'totp.scan':
      case 'totp.paste':
      case 'totp.pending':
      case 'totp.save': {
        const s = await state();
        if (s.status !== 'unlocked') return { ok: true, state: s };
        await touch();
        if (msg.type === 'totp.unlock') { await unlockCodes(msg.password); return { ok: true, state: s, codes: await codes() }; }
        if (msg.type === 'totp.codes') return (await codesAllowed()) ? { ok: true, state: s, codes: await codes() } : { ok: true, state: s, codesLocked: true };
        if (msg.type === 'totp.scan') return { ok: true, state: s, pending: await scanVisibleTab() };
        if (msg.type === 'totp.paste') return { ok: true, state: s, pending: await pasteAuthenticator(msg.uri) };
        if (msg.type === 'totp.pending') return { ok: true, state: s, pending: await pendingAuthenticator() };
        if (msg.type === 'totp.save') { await savePending(msg.entryId, msg.name); return { ok: true, state: s }; }
        if (msg.type === 'entries.list') return { ok: true, state: s, entries: summaries(await entries()) };
        if (msg.type === 'tab.matches') {
          const { site, matches } = await tabMatches();
          return { ok: true, state: s, site, matches: summaries(matches) };
        }
        if (msg.type === 'tab.fill') { await fillActiveTab(msg.entryId); return { ok: true, state: s }; }
        // Reveal one value to the popup (an extension page) for copying.
        const { entry } = await openEntry(msg.entryId);
        if (entry.type !== 'login') throw new Error('Not a login');
        return { ok: true, state: s, value: msg.field === 'username' ? (entry.usernames[0] ?? '') : entry.password };
      }
    }
    const s = await state();
    if (s.status === 'unlocked') await touch();
    return { ok: true, state: s };
  } catch (e) {
    // Messages are user-facing and never contain secret values.
    return { ok: false, error: (e as Error).message || 'Something went wrong', state: await state().catch(() => undefined) };
  }
}

chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  const type = (raw as { type?: unknown } | null)?.type;
  if (fromExtensionPage(sender)) {
    if ((raw as { target?: string } | null)?.target === 'offscreen') return false; // meant for the offscreen document
    // Progress from the offscreen save worker.
    const r = raw as { target?: string; type?: string; id?: unknown; status?: unknown; progress?: unknown; error?: unknown } | null;
    if (r?.target === 'background' && r.type === 'save.progress' && sender.url?.includes('/offscreen.html')) {
      const statuses = ['saving', 'done', 'error', 'cancelled', 'duplicate'];
      if (typeof r.id === 'string' && statuses.includes(String(r.status))) {
        onSaveProgress({ id: r.id, status: r.status as 'saving', progress: typeof r.progress === 'number' ? r.progress : undefined, error: typeof r.error === 'string' ? r.error.slice(0, 300) : undefined });
      }
      return false;
    }
    if (typeof type === 'string' && type.startsWith('inline.')) {
      const msg = parseInlineRequest(raw);
      if (!msg || !sender.tab) return false;
      void touch();
      const handler = msg.type === 'inline.warn.info' || msg.type === 'inline.warn.decide' ? handleWarning(msg, sender) : handleInline(msg, sender);
      void handler.then(
        (r) => sendResponse({ ok: true, data: r }),
        (e: Error) => sendResponse({ ok: false, error: e.message || 'Something went wrong' }),
      );
      return true;
    }
    void handlePopup(raw).then(sendResponse);
    return true;
  }
  // Anything else must be a content script in a web page.
  const msg = parseContentRequest(raw);
  if (!msg || !sender.tab) return false;
  void handleContent(msg, sender).then(sendResponse, () => sendResponse({}));
  return true;
});

// Right-click menu: Save to Moments (library/albums), the downloader for video sites, and QR scan.
chrome.runtime.onInstalled.addListener(() => void syncMenus());
chrome.runtime.onStartup.addListener(() => { void syncMenus(); void pullGlass(true); });

// Signed in on the Moments website? Connect the extension too, without asking (see web.ts).
// SPA navigation (e.g. sign-in → Photos) changes the URL without a page load, so watch both.
chrome.runtime.onInstalled.addListener(() => void autoConnect().then((c) => { if (c) void syncMenus(); }));
chrome.runtime.onStartup.addListener(() => void autoConnect().then((c) => { if (c) void syncMenus(); }));
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (!(change.status === 'complete' || change.url) || !isWebOrigin(tab.url)) return;
  void autoConnect(new URL(tab.url!).origin).then((c) => { if (c) { void syncMenus(); void pullGlass(true); } });
});

// Glass settings follow the Moments account (see glassSync.ts).
watchGlass();
chrome.contextMenus.onClicked.addListener((info, tab) => {
  const id = String(info.menuItemId);
  void (async () => {
    const unlocked = (await state()).status === 'unlocked';
    const openPopup = () => chrome.action.openPopup().catch(() => chrome.windows.create({ url: chrome.runtime.getURL('popup.html'), type: 'popup', width: 380, height: 600 }));
    if (id === 'moments-scan-qr') {
      if (unlocked) await scanVisibleTab(tab?.windowId).catch(() => {});
      await chrome.action.openPopup().catch(() => chrome.windows.create({ url: chrome.runtime.getURL('popup.html#authenticator'), type: 'popup', width: 380, height: 600 }));
      return;
    }
    if (!unlocked) { await openPopup(); return; }
    if (id === 'moments-pipeline') {
      const target = info.linkUrl && isPipelineSite(info.linkUrl) ? info.linkUrl : info.pageUrl ?? tab?.url ?? '';
      await sendToPipeline(target, tab?.title ?? 'Video').catch(() => {});
      return;
    }
    if (!id.startsWith('save|') || id === 'save|locked' || id === 'save|sep') return;
    const [, album, login] = id.split('|');
    const albumId = album === 'library' ? null : album;
    const albumName = albumId ? albumTitle(albumId) : 'Library';
    const media = info.mediaType === 'image' || info.mediaType === 'video' ? info.srcUrl : undefined;
    const url = media ?? info.linkUrl;
    try {
      if (url) await startSave({ url, albumId, albumTitle: albumName, withLogin: login === 'login', title: titleFor(url, tab?.title ?? 'Saved from the web'), kind: 'url' });
      else if (tab?.windowId !== undefined) await startSave({ url: await capturePage(tab.windowId), albumId, albumTitle: albumName, withLogin: false, title: `${(tab.title ?? 'Page').slice(0, 90)} (screenshot).png`, kind: 'screenshot' });
    } catch (e) {
      void chrome.notifications.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title: 'Couldn’t save to Moments', message: (e as Error).message || 'Something went wrong' });
    }
  })();
});

// Keyboard shortcut: fill the best match on this site (a user gesture, so activeTab applies).
chrome.commands.onCommand.addListener((command) => {
  if (command === 'fill-login') void fillActiveTab().catch(() => {});
});

// Auto-lock: check every minute; lock immediately when the computer locks. Clear copied secrets.
chrome.alarms.create('auto-lock', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'auto-lock') void lockIfIdle().then(async () => { if ((await state()).status !== 'unlocked') forgetPending(); });
  if (a.name === 'clipboard-clear') void clearClipboard().catch(() => {});
});
chrome.idle.onStateChanged.addListener((s) => { if (s === 'locked') void lockAll(); });
// Auto-lock from the alarm also needs the menu to drop album names.
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'auto-lock') void state().then((st) => { if (st.status !== 'unlocked') void syncMenus(); }); });

// Field icons on every site only when the user granted the optional host permission.
void syncContentScripts().catch(() => {});
chrome.permissions.onAdded.addListener(() => void syncContentScripts().catch(() => {}));
chrome.permissions.onRemoved.addListener(() => void syncContentScripts().catch(() => {}));
