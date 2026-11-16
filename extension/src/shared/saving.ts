/** Pure helpers for "Save to Moments" (unit-tested). */

export const PIPELINE_SITES = ['youtube.com', 'youtu.be', 'instagram.com', 'tiktok.com', 'x.com', 'twitter.com', 'vimeo.com', 'facebook.com', 'reddit.com', 'twitch.tv', 'dailymotion.com', 'soundcloud.com'];

const TRACKING = /^(utm_[a-z]+|fbclid|gclid|dclid|msclkid|igshid|si|feature|pp|ref|ref_src|ref_url|s|t_?id)$/i;
const KEEP = new Set(['v', 'list', 'index', 't', 'start']);

/** Strips tracking parameters and the fragment, but keeps the ones yt-dlp needs (v=, list=, t=…). */
export function cleanVideoUrl(raw: string): string {
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Not a web address');
  url.hash = '';
  for (const k of [...url.searchParams.keys()]) if (!KEEP.has(k) && TRACKING.test(k)) url.searchParams.delete(k);
  return url.toString();
}

export function isPipelineSite(raw: string) {
  try {
    const h = new URL(raw).hostname.toLowerCase();
    return PIPELINE_SITES.some((d) => h === d || h.endsWith(`.${d}`));
  } catch { return false; }
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/svg+xml': 'svg', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'application/pdf': 'pdf', 'application/zip': 'zip' };

/** A safe file name: keep the original, add an extension matching the type when it has none. */
export function fileName(raw: string, type: string) {
  // Control characters are stripped on purpose (they're invalid in file names).
  // eslint-disable-next-line no-control-regex
  const clean = raw.replace(/[\\/:*?"<>|]+/g, ' ').replace(/[\u0000-\u001f]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Saved from the web';
  const ext = EXT[type.split(';')[0].trim().toLowerCase()];
  return ext && !/\.[a-z0-9]{2,5}$/i.test(clean) ? `${clean}.${ext}` : clean;
}

/** The last path segment of a URL, as a title. */
export function titleFromUrl(url: string, fallback: string) {
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    return (name || fallback).slice(0, 120);
  } catch { return fallback.slice(0, 120); }
}
