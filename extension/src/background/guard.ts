/**
 * Security extras (Phase 7.4): wrong-site (phishing) warnings, lookalike-site warnings, breach checks
 * and vault health.
 *
 * The wrong-site check keeps HMAC-SHA256(password) for every saved login under a random key made for
 * this unlock. Both live only in this worker's memory and are dropped on lock; no password or hash is
 * ever stored or sent anywhere.
 */
import { analyzePasswordHealth, checkPwnedPassword, type SecretEntry } from '../../../src/services/secrets';
import { entries, openEntry } from './vault';
import { entryScore, parseWebUrl, registrableDomain } from '../shared/match';
import { lookalikeOf } from '../shared/lookalike';
import { supportsTotp } from '../shared/twofa';
import type { HealthReport } from '../shared/protocol';

let hmacKey: CryptoKey | null = null;
let byPassword: Map<string, { id: string; name: string; urls: { url: string; matchRule: string }[] }[]> | null = null;
let building: Promise<void> | null = null;

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const mac = async (value: string) => hex(await crypto.subtle.sign('HMAC', hmacKey!, enc.encode(value)));

async function build() {
  hmacKey = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const map: NonNullable<typeof byPassword> = new Map();
  for (const e of (await entries()).filter((x) => x.type === 'login')) {
    const { entry } = await openEntry(e.id).catch(() => ({ entry: null as SecretEntry | null }));
    if (entry?.type !== 'login' || !entry.password) continue;
    const k = await mac(entry.password);
    map.set(k, [...(map.get(k) ?? []), { id: e.id, name: e.name, urls: e.urls }]);
  }
  byPassword = map;
}

async function ready() {
  if (byPassword) return;
  building ??= build().finally(() => { building = null; });
  await building;
}

/** Drops the HMAC key and the hashed-password set (on lock and after edits). */
export function forgetGuard() {
  hmacKey = null;
  byPassword = null;
}

export interface PhishHit { entryId: string; entryName: string; savedFor: string }

/**
 * A password typed on `pageUrl` that you saved for a different site. Null when it isn't a saved
 * password, or when any login using it is saved for this site (or its registrable domain).
 */
export async function wrongSite(password: string, pageUrl: URL): Promise<PhishHit | null> {
  await ready();
  const hits = byPassword?.get(await mac(password));
  if (!hits?.length) return null;
  // Any login using it on this site, or anywhere on this registrable domain, means it's not phishing.
  const page = registrableDomain(pageUrl.hostname);
  if (hits.some((h) => entryScore(h.urls, pageUrl) > 0 || h.urls.some((u) => { const s = parseWebUrl(u.url); return s !== null && registrableDomain(s.hostname) === page; }))) return null;
  const first = hits.find((h) => h.urls.length) ?? hits[0];
  const saved = first.urls[0] ? parseWebUrl(first.urls[0].url) : null;
  return { entryId: first.id, entryName: first.name, savedFor: saved ? registrableDomain(saved.hostname) : first.name };
}

/** The saved site this page imitates, if any (checked before you type anything). */
export async function lookalikeFor(pageUrl: URL): Promise<string | null> {
  const hosts = (await entries()).flatMap((e) => e.urls.map((u) => parseWebUrl(u.url)?.hostname ?? '')).filter(Boolean);
  return hosts.length ? lookalikeOf(pageUrl.hostname, hosts) : null;
}

/** Breach count for one password (k-anonymity: only a 5-character SHA-1 prefix leaves the browser). */
export const breaches = (password: string) => checkPwnedPassword(password).catch(() => null);

/** Vault health: weak, reused, old, (optionally) breached, and 2FA available but not set up. */
export async function health(checkBreaches: boolean): Promise<HealthReport> {
  const rows: { id: string; name: string; entry: SecretEntry; createdAt: number }[] = [];
  for (const e of await entries()) {
    const opened = await openEntry(e.id).catch(() => null);
    if (opened) rows.push({ id: e.id, name: e.name, entry: opened.entry, createdAt: (opened.record as { createdAt?: number }).createdAt ?? Date.now() });
  }
  type Row = (typeof rows)[number];
  const report = analyzePasswordHealth(rows) as unknown as Record<'weak' | 'reused' | 'old' | 'noTotp', Row[]>;
  const pick = (list: Row[]) => list.map((r) => ({ id: r.id, name: r.name }));
  const twoFactorAvailable = report.noTotp.filter((r) => r.entry.type === 'login' && supportsTotp(r.entry.urls.map((u) => u.url)));
  let breached: { id: string; name: string; count: number }[] | null = null;
  if (checkBreaches) {
    breached = [];
    for (const r of rows) {
      if (r.entry.type !== 'login' || !r.entry.password) continue;
      const count = await breaches(r.entry.password);
      if (count) breached.push({ id: r.id, name: r.name, count });
    }
  }
  return { total: rows.filter((r) => r.entry.type === 'login').length, weak: pick(report.weak), reused: pick(report.reused), old: pick(report.old), twoFactorAvailable: pick(twoFactorAvailable), breached };
}
