/**
 * Frame identity and fill warnings, from Chrome's `sender` only (rule 2): a message body can't
 * change which site the background thinks it's talking to.
 */
import { parseWebUrl } from './match.ts';

export interface Frame { tabId: number; frameId: number; url: URL; pageUrl: URL | null }
export interface SenderLike { id?: string; tab?: { id?: number; url?: string }; frameId?: number; url?: string; origin?: string }

/** Null for anything that isn't an http(s) page frame of a tab, sent by this extension's content script. */
export function frameOf(sender: SenderLike, extensionId: string): Frame | null {
  if (sender.id !== extensionId || !sender.tab?.id || typeof sender.frameId !== 'number' || !sender.url) return null;
  const url = parseWebUrl(sender.url);
  if (!url) return null;
  // sender.origin is the frame's true origin (it differs from sender.url for about:blank/srcdoc frames).
  if (sender.origin && sender.origin !== 'null' && sender.origin !== url.origin) return null;
  return { tabId: sender.tab.id, frameId: sender.frameId, url, pageUrl: sender.tab.url ? parseWebUrl(sender.tab.url) : null };
}

export interface Warning { kind: 'cross-origin' | 'insecure' | 'form-insecure' | 'form-elsewhere'; frameOrigin: string; pageOrigin: string; formOrigin?: string }

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Cross-origin child frames, plain-http pages, and forms that post the password over http or to
 * another site need an explicit "fill anyway". `formOrigin` is where the form submits (null = same page).
 */
export function warningFor(f: Frame, formOrigin: string | null = null): Warning | null {
  const pageOrigin = f.pageUrl?.origin ?? '';
  if (f.frameId !== 0 && f.url.origin !== pageOrigin) return { kind: 'cross-origin', frameOrigin: f.url.origin, pageOrigin: pageOrigin || 'unknown' };
  if (f.url.protocol === 'http:' && !LOCAL.includes(f.url.hostname)) return { kind: 'insecure', frameOrigin: f.url.origin, pageOrigin };
  if (formOrigin && formOrigin !== f.url.origin) {
    const form = new URL(formOrigin);
    if (form.protocol === 'http:' && !LOCAL.includes(form.hostname)) return { kind: 'form-insecure', frameOrigin: f.url.origin, pageOrigin, formOrigin };
    return { kind: 'form-elsewhere', frameOrigin: f.url.origin, pageOrigin, formOrigin };
  }
  return null;
}
