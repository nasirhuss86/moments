/**
 * Matching a page against saved login URLs (rule 6 of the brief).
 *
 * - 'exact'    same origin and same path
 * - 'hostname' same scheme, host and port
 * - 'domain'   same scheme and same registrable domain (eTLD+1, from the bundled public-suffix list
 *              in `tldts`, private suffixes included so `alice.github.io` ≠ `bob.github.io`)
 *
 * Never "ends with": `example.com.evil.net` and `evil-example.com` don't match `example.com`.
 * Unicode lookalikes are compared after the URL parser converts them to punycode, so `examplе.com`
 * (Cyrillic е) is `xn--exampl-gwg.com` and doesn't match either. http and https never match each other.
 */
import { getDomain, getDomainWithoutSuffix } from 'tldts';

export type MatchRule = 'domain' | 'hostname' | 'exact';
export interface SavedUrl { url: string; matchRule: MatchRule | string }

/** Parses an http(s) URL; stored URLs without a scheme are treated as https. Anything else is null. */
export function parseWebUrl(raw: string): URL | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

/**
 * Shared-hosting suffixes missing from the public-suffix list, where unrelated customers get sibling
 * subdomains (`*` = any one label). Without these, `you.eastus.cloudapp.azure.com` would count as the
 * site "azure.com" and a "whole site" login would match every other customer's VM.
 */
const EXTRA_SUFFIXES = [
  '*.cloudapp.azure.com', // Azure VM DNS names: <name>.<region>.cloudapp.azure.com
  '*.azurecontainerapps.io', // <app>.<environment>.<region>.azurecontainerapps.io
  'up.railway.app',
  'lambda-url.*.on.aws',
  'loca.lt',
  'serveo.net',
].map((s) => s.split('.'));

function extraDomain(labels: string[]): string | null {
  let best: string[] | null = null;
  for (const suffix of EXTRA_SUFFIXES) {
    if (labels.length <= suffix.length) continue;
    const tail = labels.slice(-suffix.length);
    if (!suffix.every((p, i) => p === '*' || p === tail[i])) continue;
    const domain = labels.slice(-(suffix.length + 1));
    if (!best || domain.length > best.length) best = domain;
  }
  return best ? best.join('.') : null;
}

/** Registrable domain, or the hostname itself for IPs, localhost and single-label hosts. */
export function registrableDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const extra = extraDomain(host.split('.'));
  if (extra) return extra;
  return getDomain(host, { allowPrivateDomains: true }) ?? host;
}

/**
 * A short, readable name for a site, used to name saved logins:
 * `moments-cloud.eastus.cloudapp.azure.com` → "Moments Cloud", `github.com` → "Github".
 * IP addresses and single-label hosts are kept as they are.
 */
export function siteLabel(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (/^[\d.]+$/.test(host) || host.includes(':') || !host.includes('.')) return host;
  const extra = extraDomain(host.split('.'));
  const base = extra ? extra.split('.')[0] : getDomainWithoutSuffix(host, { allowPrivateDomains: true }) || host;
  const words = base.split(/[-_]+/).filter(Boolean);
  return words.length ? words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : host;
}

const path = (u: URL) => u.pathname.replace(/\/+$/, '') || '/';

/** 3 = exact, 2 = hostname, 1 = domain, 0 = no match. */
export function matchScore(saved: SavedUrl, page: string | URL): number {
  const s = parseWebUrl(saved.url);
  const p = typeof page === 'string' ? parseWebUrl(page) : page;
  if (!s || !p || s.protocol !== p.protocol) return 0;
  const rule = saved.matchRule === 'exact' || saved.matchRule === 'hostname' ? saved.matchRule : 'domain';
  if (rule === 'exact') return s.origin === p.origin && path(s) === path(p) ? 3 : 0;
  if (s.host === p.host) return 2; // host includes the port
  if (rule === 'hostname') return 0;
  if (s.port !== p.port) return 0;
  return registrableDomain(s.hostname) === registrableDomain(p.hostname) ? 1 : 0;
}

/** Best score of an entry's URL list against a page. */
export const entryScore = (urls: SavedUrl[], page: string | URL) => urls.reduce((best, u) => Math.max(best, matchScore(u, page)), 0);
