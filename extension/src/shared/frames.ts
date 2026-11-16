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

export interface Warning { kind: 'cross-origin' | 'insecure'; frameOrigin: string; pageOrigin: string }

/** Cross-origin child frames and plain-http pages need an explicit "fill anyway". */
export function warningFor(f: Frame): Warning | null {
  const pageOrigin = f.pageUrl?.origin ?? '';
  if (f.frameId !== 0 && f.url.origin !== pageOrigin) return { kind: 'cross-origin', frameOrigin: f.url.origin, pageOrigin: pageOrigin || 'unknown' };
  if (f.url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(f.url.hostname)) return { kind: 'insecure', frameOrigin: f.url.origin, pageOrigin };
  return null;
}
