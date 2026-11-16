import { api, get, post } from './api';
import type { Access, NotificationKind } from '../types';

/** One entry in the bell, as returned by GET /notifications (plus the browser-only vault one). */
export type Notification =
  | { type: 'joined'; albumId: string; name: string; at: number }
  | { type: 'added'; albumId: string; name: string; count: number; at: number }
  | { type: 'comment'; albumId: string; itemId: string | null; name: string; at: number }
  | { type: 'share_viewed' | 'share_downloaded'; id: string; shareId: string; secure: boolean; shareKind: 'items' | 'album' | null; albumId: string | null; views?: number; at: number }
  | { type: 'guest_upload'; dropId: string; albumId: string; count: number; at: number }
  | { type: 'automation_done' | 'automation_failed'; jobId: string; name: string; at: number }
  | { type: 'cookies_reauth'; id: string; kind: 'youtube' | 'google' | 'cloud'; provider?: string; at: number }
  | { type: 'security'; id: string; event: 'new_sign_in' | 'two_factor_enabled' | 'two_factor_disabled' | 'password_changed'; device: string | null; at: number }
  | { type: 'webhook_disabled'; id: string; webhookId: string; at: number }
  | { type: 'vault_expiring'; count: number; at: number };

/** Which Settings toggle controls a notification. */
export function notificationKind(n: Notification): NotificationKind {
  return n.type === 'joined' || n.type === 'added' || n.type === 'comment' ? 'album_activity' : n.type;
}

/** Muted kinds are passed to the server, so they are neither fetched nor counted as unread. */
export const fetchNotifications = (muted: NotificationKind[]) => {
  const hide = muted.filter((k) => k !== 'vault_expiring');
  return get<{ items: Notification[]; seenAt: number }>(`/notifications${hide.length ? `?hide=${hide.join(',')}` : ''}`);
};

export const markNotificationsSeen = () => post('/notifications/seen');

/**
 * Tells the owner of a shared link that a visitor saved originals. Best effort: a failure here
 * must never block the download itself. Only applies to items opened through a share link.
 */
export function reportShareDownload(items: { access?: Access }[]) {
  const share = items.map((i) => i.access).find((a): a is Extract<Access, { type: 'share' }> => a?.type === 'share');
  if (!share) return;
  const headers: Record<string, string> = {};
  if (share.access) headers['x-share-access'] = share.access;
  if (share.viewToken) headers['x-share-view'] = share.viewToken;
  void api(`/public/shares/${share.shareId}/downloaded`, { method: 'POST', body: {}, headers }).catch(() => {});
}

/** "Chrome on Windows" from a stored user agent; falls back to "a new device". */
export function describeDevice(ua: string | null): string {
  if (!ua) return 'a new device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? 'a new device';
}
