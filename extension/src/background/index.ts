/**
 * Moments extension service worker: holds the keys (see vault.ts), answers the popup, and locks
 * on idle, on system lock and on browser restart (storage.session is cleared then).
 */
import { parsePopupRequest, type PopupResponse } from '../shared/protocol';
import { completeTwoFactor, entries, lock, lockIfIdle, signIn, signOut, state, summaries, touch, unlock } from './vault';

const EXTENSION_ORIGIN = new URL(chrome.runtime.getURL('')).origin;

/**
 * Popup messages must come from this extension's own pages (popup, or an extension page in a tab),
 * never from a content script: those report the web page's URL, so the origin check refuses them.
 */
function fromExtensionPage(sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id || typeof sender.url !== 'string') return false;
  try {
    return new URL(sender.url).origin === EXTENSION_ORIGIN && (!sender.origin || sender.origin === EXTENSION_ORIGIN);
  } catch {
    return false;
  }
}

async function handle(raw: unknown): Promise<PopupResponse> {
  const msg = parsePopupRequest(raw);
  if (!msg) return { ok: false, error: 'Bad request' };
  try {
    switch (msg.type) {
      case 'state.get': break;
      case 'auth.signIn': await signIn(msg.username, msg.password, msg.deviceName); break;
      case 'auth.twoFactor': await completeTwoFactor(msg.code); break;
      case 'vault.unlock': await unlock(msg.password); break;
      case 'vault.lock': await lock(); break;
      case 'auth.signOut': await signOut(); break;
      case 'entries.list': {
        const s = await state();
        if (s.status !== 'unlocked') return { ok: true, state: s };
        await touch();
        return { ok: true, state: s, entries: summaries(await entries()) };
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
  if (!fromExtensionPage(sender)) return false;
  void handle(raw).then(sendResponse);
  return true; // async response
});

// Auto-lock: check every minute; lock immediately when the computer locks.
chrome.alarms.create('auto-lock', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'auto-lock') void lockIfIdle(); });
chrome.idle.onStateChanged.addListener((s) => { if (s === 'locked') void lock(); });
