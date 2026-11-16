/**
 * Moments extension service worker: holds the keys (see vault.ts), answers the popup, the in-page
 * menu (inline iframe) and the content script, and locks on idle, on system lock and on browser restart.
 */
import { parseContentRequest, parseInlineRequest, parsePopupRequest, type PopupResponse } from '../shared/protocol';
import { completeTwoFactor, entries, lock, lockIfIdle, openEntry, signIn, signOut, state, summaries, touch, unlock } from './vault';
import { clearClipboard, fillActiveTab, forgetPending, handleContent, handleInline, scheduleClipboardClear, syncContentScripts, tabMatches } from './fill';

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
  await lock();
}

async function handlePopup(raw: unknown): Promise<PopupResponse> {
  const msg = parsePopupRequest(raw);
  if (!msg) return { ok: false, error: 'Bad request' };
  try {
    switch (msg.type) {
      case 'state.get': break;
      case 'auth.signIn': await signIn(msg.username, msg.password, msg.deviceName); break;
      case 'auth.twoFactor': await completeTwoFactor(msg.code); break;
      case 'vault.unlock': await unlock(msg.password); break;
      case 'vault.lock': await lockAll(); break;
      case 'auth.signOut': forgetPending(); await signOut(); break;
      case 'sites.sync': await syncContentScripts(); break;
      case 'clipboard.clearLater': await scheduleClipboardClear(); break;
      case 'entries.list':
      case 'tab.matches':
      case 'tab.fill':
      case 'entry.reveal': {
        const s = await state();
        if (s.status !== 'unlocked') return { ok: true, state: s };
        await touch();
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
    if (typeof type === 'string' && type.startsWith('inline.')) {
      const msg = parseInlineRequest(raw);
      if (!msg || !sender.tab) return false;
      void touch();
      void handleInline(msg, sender).then(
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

// Field icons on every site only when the user granted the optional host permission.
void syncContentScripts().catch(() => {});
chrome.permissions.onAdded.addListener(() => void syncContentScripts().catch(() => {}));
chrome.permissions.onRemoved.addListener(() => void syncContentScripts().catch(() => {}));
