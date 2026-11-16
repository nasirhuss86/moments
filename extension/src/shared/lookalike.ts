/**
 * Lookalike-site detection (Phase 7.4): a page whose registrable domain imitates one you have a
 * saved login for. Two signals, both on the registrable domain (eTLD+1):
 * - a Unicode/punycode domain whose Latin "skeleton" equals a saved domain (Cyrillic "е" for "e"…);
 * - an ASCII domain within edit distance 2 of a saved domain (examp1e.com, exarnple.com…).
 * Real subdomains of a saved site share its registrable domain, so they're never flagged.
 */
import { registrableDomain } from './match.ts';

// --- Punycode (RFC 3492) decoding: Chrome gives hostnames as xn--… -----------------------------------
const BASE = 36, TMIN = 1, TMAX = 26, SKEW = 38, DAMP = 700, INITIAL_BIAS = 72, INITIAL_N = 128;

function adapt(delta: number, numPoints: number, first: boolean) {
  delta = first ? Math.floor(delta / DAMP) : delta >> 1;
  delta += Math.floor(delta / numPoints);
  let k = 0;
  while (delta > ((BASE - TMIN) * TMAX) >> 1) { delta = Math.floor(delta / (BASE - TMIN)); k += BASE; }
  return k + Math.floor(((BASE - TMIN + 1) * delta) / (delta + SKEW));
}

function decodeLabel(input: string): string {
  const output: number[] = [];
  const basic = input.lastIndexOf('-');
  for (let j = 0; j < Math.max(0, basic); j++) output.push(input.charCodeAt(j));
  let n = INITIAL_N, bias = INITIAL_BIAS, i = 0;
  for (let idx = basic > 0 ? basic + 1 : 0; idx < input.length;) {
    const oldi = i;
    for (let w = 1, k = BASE; ; k += BASE) {
      if (idx >= input.length) throw new Error('bad punycode');
      const c = input.charCodeAt(idx++);
      const digit = c - 48 < 10 ? c - 22 : c - 65 < 26 ? c - 65 : c - 97 < 26 ? c - 97 : BASE;
      if (digit >= BASE) throw new Error('bad punycode');
      i += digit * w;
      const t = k <= bias ? TMIN : k >= bias + TMAX ? TMAX : k - bias;
      if (digit < t) break;
      w *= BASE - t;
    }
    bias = adapt(i - oldi, output.length + 1, oldi === 0);
    n += Math.floor(i / (output.length + 1));
    i %= output.length + 1;
    output.splice(i++, 0, n);
  }
  return String.fromCodePoint(...output);
}

/** "xn--exampl-gwg.com" → "examplе.com" (with the Cyrillic е). */
export function toUnicode(host: string): string {
  return host.split('.').map((label) => {
    if (!label.startsWith('xn--')) return label;
    try { return decodeLabel(label.slice(4)); } catch { return label; }
  }).join('.');
}

// Common Latin lookalikes from Cyrillic, Greek and others (a small, high-signal subset of Unicode confusables).
const CONFUSABLES: Record<string, string> = {
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'ѕ': 's', 'ԁ': 'd', 'ɡ': 'g', 'һ': 'h', 'ӏ': 'l', 'ո': 'n', 'ս': 'u', 'ԛ': 'q', 'ԝ': 'w', 'к': 'k', 'м': 'm', 'т': 't', 'в': 'b', 'н': 'h',
  'α': 'a', 'ο': 'o', 'ν': 'v', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'ι': 'i', 'κ': 'k', 'χ': 'x', 'ε': 'e',
  'ⅼ': 'l', 'ı': 'i', 'ℓ': 'l', '０': '0', '１': '1', 'ꞁ': 'l', 'ɑ': 'a', 'ǀ': 'l',
};

/** Latin skeleton of a (Unicode) domain: confusables mapped, accents removed, lowercased. */
export function skeleton(domain: string): string {
  return [...domain.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()].map((ch) => CONFUSABLES[ch] ?? ch).join('');
}

export function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** Classic ASCII disguises: "rn" looks like "m", "1" like "l", "0" like "o", "vv" like "w", "cl" like "d". */
const asciiFold = (s: string) => s.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd').replace(/1/g, 'l').replace(/0/g, 'o');

/** The saved domain this page imitates, or null. `saved` are hostnames from your saved logins. */
export function lookalikeOf(pageHost: string, saved: string[]): string | null {
  const page = registrableDomain(pageHost.toLowerCase());
  const savedDomains = [...new Set(saved.map((h) => registrableDomain(h.toLowerCase())))];
  if (savedDomains.includes(page)) return null; // it's (a subdomain of) a site you use
  const unicode = toUnicode(page);
  const pageSkeleton = skeleton(unicode);
  const pageLabel = pageSkeleton.split('.')[0];
  for (const d of savedDomains) {
    if (unicode !== page && skeleton(toUnicode(d)) === pageSkeleton) return d; // homograph
    const label = skeleton(d).split('.')[0];
    if (label.length < 5 || pageLabel === label) continue; // too short to judge ("ab" vs "ac")
    if (asciiFold(pageLabel) === asciiFold(label)) return d; // exarnple, paypa1, g00gle
    // One typo for short names, two for long ones; github vs gitlab (2 apart) stays unflagged.
    if (editDistance(pageLabel, label) <= (label.length >= 8 ? 2 : 1)) return d;
  }
  return null;
}
