import { b64u, fromB64u, importAes, randomBytes, unwrapRaw, wrapRaw, encryptBytes, decryptBytes } from './vault.ts';
import { EFF_WORDS } from './data/eff-words.ts';

export type SecretKind = 'login' | 'api_key' | 'ssh_key' | 'secure_note' | 'payment_card' | 'identity' | 'wifi' | 'recovery_codes';
export interface SecretUrl { url: string; matchRule: 'domain' | 'exact' | 'hostname' }
export interface SecretCustomField { label: string; value: string; type: 'text' | 'hidden' | 'boolean' }
export interface SecretPair { label: string; value: string }
export interface SecretBase { type: SecretKind; name: string; folder: string; tags: string[]; favorite: boolean; notes: string }
export type SecretEntry =
  | (SecretBase & { type: 'login'; usernames: string[]; password: string; urls: SecretUrl[]; totpSecret: string; totpAlgorithm: 'SHA1' | 'SHA256' | 'SHA512'; totpDigits: 6 | 8; totpPeriod: 30 | 60; customFields: SecretCustomField[] })
  | (SecretBase & { type: 'api_key'; service: string; environment: 'prod' | 'staging' | 'dev' | 'custom'; customEnvironment: string; pairs: SecretPair[]; scopes: string[]; createdOn: string; rotatedOn: string; expiresOn: string; docsUrl: string })
  | (SecretBase & { type: 'ssh_key'; privateKey: string; publicKey: string; passphrase: string; fingerprint: string; hosts: string[] })
  | (SecretBase & { type: 'secure_note'; body: string })
  | (SecretBase & { type: 'payment_card'; cardholder: string; number: string; expiryMonth: string; expiryYear: string; cvv: string; billingNote: string })
  | (SecretBase & { type: 'identity'; legalName: string; address: string; phone: string; email: string; idNumbers: SecretPair[] })
  | (SecretBase & { type: 'wifi'; ssid: string; password: string; security: 'WPA' | 'WEP' | 'none' | 'other'; customSecurity: string })
  | (SecretBase & { type: 'recovery_codes'; service: string; codes: Array<{ value: string; used: boolean }> });

export interface SecretEnvelope { encData: string; wrappedKey: string }
export interface SecretCipherRow extends SecretEnvelope { id: string; revision?: number; createdAt?: number; updatedAt?: number; deletedAt?: number | null }
export function parseSecretUrls(source: string): SecretUrl[] {
  return source.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const rule = /^\[(domain|exact|hostname)\]\s*/i.exec(line);
    const matchRule = (rule?.[1]?.toLowerCase() ?? 'domain') as SecretUrl['matchRule'];
    return { url: rule ? line.slice(rule[0].length).trim() : line, matchRule };
  }).filter((item) => Boolean(item.url));
}
export function parseSecretCustomFields(source: string): SecretCustomField[] {
  return source.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const typeMatch = /^\[(hidden|boolean)\]\s*/i.exec(line);
    const type = (typeMatch?.[1]?.toLowerCase() ?? 'text') as SecretCustomField['type'];
    const content = typeMatch ? line.slice(typeMatch[0].length) : line;
    const separator = content.indexOf('=');
    return { label: (separator < 0 ? content : content.slice(0, separator)).trim(), value: separator < 0 ? '' : content.slice(separator + 1), type };
  }).filter((item) => Boolean(item.label));
}
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const MAX_SECRET_CIPHERTEXT = 65_536;
const secretDataAad = (id: string) => `moments-secret-data-v1:${id}`;
const secretKeyAad = (id: string) => `moments-secret-key-v1:${id}`;

export async function createSecretEnvelope(id: string, value: SecretEntry, secureKey: CryptoKey): Promise<SecretEnvelope> {
  if (!/^s_[a-zA-Z0-9_-]{12,64}$/.test(id)) throw new Error('Invalid secure entry identifier.');
  const json = encoder.encode(JSON.stringify(value));
  const raw = randomBytes(32);
  try {
    const itemKey = await importAes(raw, false);
    const encrypted = await encryptBytes(itemKey, json, secretDataAad(id));
    if (encrypted.byteLength > MAX_SECRET_CIPHERTEXT) throw new Error('Each Secure Vault entry must be 64 KB or smaller.');
    return { encData: b64u(encrypted), wrappedKey: await wrapRaw(raw, secureKey, secretKeyAad(id)) };
  } finally {
    raw.fill(0);
    json.fill(0);
  }
}

export async function openSecretEnvelope(row: SecretCipherRow, secureKey: CryptoKey): Promise<SecretEntry> {
  let raw: Uint8Array<ArrayBuffer> | null = null;
  let plaintext: ArrayBuffer | null = null;
  try {
    raw = await unwrapRaw(row.wrappedKey, secureKey, secretKeyAad(row.id));
    const itemKey = await importAes(raw, false);
    const bytes = fromB64u(row.encData);
    if (bytes.byteLength > MAX_SECRET_CIPHERTEXT) throw new Error('Entry is too large.');
    plaintext = await decryptBytes(itemKey, bytes, secretDataAad(row.id));
    const parsed: unknown = JSON.parse(decoder.decode(plaintext));
    const valid = validateSecretEntry(parsed);
    if (!valid) throw new Error('This Secure Vault entry is invalid.');
    return valid;
  } catch {
    throw new Error('A Secure Vault entry could not be decrypted. It may be damaged or belong to a different key.');
  } finally {
    raw?.fill(0);
    if (plaintext) new Uint8Array(plaintext).fill(0);
  }
}

export async function updateSecretCiphertext(id: string, value: SecretEntry, wrappedKey: string, secureKey: CryptoKey): Promise<string> {
  const raw = await unwrapRaw(wrappedKey, secureKey, secretKeyAad(id));
  const json = encoder.encode(JSON.stringify(value));
  try {
    const itemKey = await importAes(raw, false);
    const encrypted = await encryptBytes(itemKey, json, secretDataAad(id));
    if (encrypted.byteLength > MAX_SECRET_CIPHERTEXT) throw new Error('Each Secure Vault entry must be 64 KB or smaller.');
    return b64u(encrypted);
  } finally {
    raw.fill(0);
    json.fill(0);
  }
}
const str = (v: unknown) => typeof v === 'string' ? v : '';
const list = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
const pairList = (v: unknown): SecretPair[] => Array.isArray(v) ? v.filter((x): x is SecretPair => Boolean(x && typeof x.label === 'string' && typeof x.value === 'string')).map((x) => ({ label: x.label.slice(0, 200), value: x.value.slice(0, 16_000) })) : [];
const customList = (v: unknown): SecretCustomField[] => Array.isArray(v) ? v.filter((x): x is SecretCustomField => Boolean(x && typeof x.label === 'string' && typeof x.value === 'string')).map((x) => ({ label: x.label.slice(0, 200), value: x.value.slice(0, 16_000), type: x.type === 'hidden' || x.type === 'boolean' ? x.type : 'text' })) : [];
const base = (v: Record<string, unknown>) => ({ name: str(v.name).slice(0, 500), folder: str(v.folder).slice(0, 500), tags: list(v.tags).slice(0, 100).map((x) => x.slice(0, 100)), favorite: v.favorite === true, notes: str(v.notes).slice(0, 16_000) });

export function validateSecretEntry(value: unknown): SecretEntry | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const common = base(v);
  switch (v.type) {
    case 'login':
      return { ...common, type: 'login', usernames: list(v.usernames).slice(0, 50), password: str(v.password).slice(0, 16_000), urls: Array.isArray(v.urls) ? v.urls.slice(0, 50).filter((x) => x && typeof x.url === 'string').map((x) => ({ url: str(x.url).slice(0, 2048), matchRule: x.matchRule === 'exact' || x.matchRule === 'hostname' ? x.matchRule : 'domain' })) : [], totpSecret: str(v.totpSecret).slice(0, 128), totpAlgorithm: v.totpAlgorithm === 'SHA256' || v.totpAlgorithm === 'SHA512' ? v.totpAlgorithm : 'SHA1', totpDigits: v.totpDigits === 8 ? 8 : 6, totpPeriod: v.totpPeriod === 60 ? 60 : 30, customFields: customList(v.customFields) };
    case 'api_key':
      return { ...common, type: 'api_key', service: str(v.service).slice(0, 500), environment: ['prod', 'staging', 'dev', 'custom'].includes(str(v.environment)) ? v.environment as 'prod' | 'staging' | 'dev' | 'custom' : 'custom', customEnvironment: str(v.customEnvironment).slice(0, 100), pairs: pairList(v.pairs).slice(0, 100), scopes: list(v.scopes).slice(0, 100).map((x) => x.slice(0, 500)), createdOn: str(v.createdOn).slice(0, 30), rotatedOn: str(v.rotatedOn).slice(0, 30), expiresOn: str(v.expiresOn).slice(0, 30), docsUrl: str(v.docsUrl).slice(0, 2048) };
    case 'ssh_key':
      return { ...common, type: 'ssh_key', privateKey: str(v.privateKey).slice(0, 16_000), publicKey: str(v.publicKey).slice(0, 16_000), passphrase: str(v.passphrase).slice(0, 16_000), fingerprint: str(v.fingerprint).slice(0, 500), hosts: list(v.hosts).slice(0, 100).map((x) => x.slice(0, 500)) };
    case 'secure_note':
      return { ...common, type: 'secure_note', body: str(v.body).slice(0, 60_000) };
    case 'payment_card':
      return { ...common, type: 'payment_card', cardholder: str(v.cardholder).slice(0, 500), number: str(v.number).slice(0, 100), expiryMonth: str(v.expiryMonth).slice(0, 2), expiryYear: str(v.expiryYear).slice(0, 4), cvv: str(v.cvv).slice(0, 8), billingNote: str(v.billingNote).slice(0, 4000) };
    case 'identity':
      return { ...common, type: 'identity', legalName: str(v.legalName).slice(0, 500), address: str(v.address).slice(0, 4000), phone: str(v.phone).slice(0, 100), email: str(v.email).slice(0, 500), idNumbers: pairList(v.idNumbers).slice(0, 50) };
    case 'wifi':
      return { ...common, type: 'wifi', ssid: str(v.ssid).slice(0, 500), password: str(v.password).slice(0, 16_000), security: v.security === 'WPA' || v.security === 'WEP' || v.security === 'none' ? v.security : 'other', customSecurity: str(v.customSecurity).slice(0, 100) };
    case 'recovery_codes':
      return { ...common, type: 'recovery_codes', service: str(v.service).slice(0, 500), codes: Array.isArray(v.codes) ? v.codes.slice(0, 500).filter((x) => x && typeof x.value === 'string').map((x) => ({ value: str(x.value).slice(0, 1000), used: x.used === true })) : [] };
    default: return null;
  }
}

function randomIndex(max: number): number {
  if (!Number.isSafeInteger(max) || max < 1 || max > 0x1_0000_0000) throw new Error('Invalid random range.');
  const range = 0x1_0000_0000;
  const cutoff = Math.floor(range / max) * max;
  const sample = new Uint32Array(1);
  let n: number;
  do { crypto.getRandomValues(sample); n = sample[0]; } while (n >= cutoff);
  return n % max;
}

export interface PasswordOptions { length: number; lowercase: boolean; uppercase: boolean; numbers: boolean; symbols: boolean }
const CHARSETS = { lowercase: 'abcdefghijklmnopqrstuvwxyz', uppercase: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', numbers: '0123456789', symbols: '!@#$%^&*()-_=+[]{}:,.?' } as const;
export function generatePassword(options: PasswordOptions): string {
  const length = options.length;
  if (!Number.isInteger(length) || length < 8 || length > 128) throw new Error('Password length must be between 8 and 128.');
  const enabled = Object.keys(CHARSETS).filter((name) => options[name as keyof PasswordOptions]) as Array<keyof typeof CHARSETS>;
  if (!enabled.length) throw new Error('Choose at least one character set.');
  if (enabled.length > length) throw new Error('Password length is too short for the selected character sets.');
  const all = [...new Set(enabled.flatMap((name) => [...CHARSETS[name]]))].join('');
  const chars = enabled.map((name) => CHARSETS[name][randomIndex(CHARSETS[name].length)]);
  while (chars.length < length) chars.push(all[randomIndex(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) { const j = randomIndex(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}
export async function checkPwnedPassword(password: string, fetcher: typeof fetch = fetch): Promise<number> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', encoder.encode(password)));
  const hash = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
  let response: Response;
  try { response = await fetcher(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, { headers: { 'Add-Padding': 'true' }, cache: 'no-store' }); }
  catch { throw new Error('Breach check could not reach the service.'); }
  if (!response.ok) throw new Error('Breach check is temporarily unavailable.');
  const suffix = hash.slice(5);
  for (const line of (await response.text()).split(/\r?\n/)) {
    const [candidate, count] = line.trim().split(':');
    if (candidate?.toUpperCase() === suffix && /^\d+$/.test(count ?? '')) return Number(count);
  }
  return 0;
}

export async function computeSshFingerprint(publicKey: string): Promise<string> {
  const parts = publicKey.trim().split(/\s+/);
  if (parts.length < 2 || !/^ssh-|^ecdsa-|^sk-/.test(parts[0])) throw new Error('Paste a valid SSH public key first.');
  let raw: Uint8Array;
  try { const binary = atob(parts[1]); raw = Uint8Array.from(binary, (char) => char.charCodeAt(0)); }
  catch { throw new Error('The SSH public key is not valid base64.'); }
  const digestInput = new ArrayBuffer(raw.byteLength);
  new Uint8Array(digestInput).set(raw);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', digestInput));
  return `SHA256:${b64u(digest).replace(/-/g, '+').replace(/_/g, '/')}`;
}
export function passwordEntropyBits(length: number, charsetSize: number) {
  return Number.isFinite(length) && Number.isFinite(charsetSize) && length > 0 && charsetSize > 1 ? length * Math.log2(charsetSize) : 0;
}

export interface PassphraseOptions { words: number; separator: string; capitalize: boolean; includeNumber: boolean }
export function generatePassphrase(options: PassphraseOptions): string {
  if (!Number.isInteger(options.words) || options.words < 3 || options.words > 10) throw new Error('Choose between 3 and 10 words.');
  const separator = options.separator.slice(0, 4) || '-';
  const words = Array.from({ length: options.words }, () => EFF_WORDS[randomIndex(EFF_WORDS.length)]);
  const formatted = words.map((word) => options.capitalize ? word[0].toUpperCase() + word.slice(1) : word);
  if (options.includeNumber) formatted.push(String(randomIndex(10)));
  return formatted.join(separator);
}
export function passphraseEntropyBits(words: number, includeNumber = false) {
  return Math.max(0, words) * Math.log2(EFF_WORDS.length) + (includeNumber ? Math.log2(10) : 0);
}

function decodeBase32(value: string): Uint8Array<ArrayBuffer> {
  const clean = value.toUpperCase().replace(/[\s=-]/g, '');
  if (!clean || !/^[A-Z2-7]+$/.test(clean)) throw new Error('Invalid authenticator secret.');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0; let acc = 0; const out: number[] = [];
  for (const char of clean) { acc = (acc << 5) | alphabet.indexOf(char); bits += 5; if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } }
  return new Uint8Array(out);
}
export interface TotpOptions { algorithm: 'SHA1' | 'SHA256' | 'SHA512'; digits: 6 | 8; period: 30 | 60 }
export async function generateTotpCode(secret: string, options: TotpOptions = { algorithm: 'SHA1', digits: 6, period: 30 }, nowMs = Date.now()): Promise<string> {
  const keyBytes = decodeBase32(secret);
  const counter = Math.floor(nowMs / 1000 / options.period);
  const message = new Uint8Array(8);
  let value = BigInt(counter);
  for (let i = 7; i >= 0; i--) { message[i] = Number(value & 255n); value >>= 8n; }
  const hash = options.algorithm === 'SHA1' ? 'SHA-1' : options.algorithm === 'SHA256' ? 'SHA-256' : 'SHA-512';
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
  const offset = mac[mac.length - 1] & 15;
  const binary = ((mac[offset] & 127) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(binary % 10 ** options.digits).padStart(options.digits, '0');
}
export function parseOtpAuthUri(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Paste a valid authenticator URI.'); }
  if (url.protocol !== 'otpauth:' || url.hostname !== 'totp') throw new Error('Only TOTP authenticator URIs are supported.');
  const secret = (url.searchParams.get('secret') ?? '').toUpperCase().replace(/[\s=-]/g, '');
  decodeBase32(secret);
  const algorithmValue = (url.searchParams.get('algorithm') ?? 'SHA1').toUpperCase();
  const algorithm = (['SHA1', 'SHA256', 'SHA512'].includes(algorithmValue) ? algorithmValue : 'SHA1') as TotpOptions['algorithm'];
  const digitValue = Number(url.searchParams.get('digits') ?? 6);
  const digits = (digitValue === 8 ? 8 : 6) as TotpOptions['digits'];
  const periodValue = Number(url.searchParams.get('period') ?? 30);
  const period = (periodValue === 60 ? 60 : 30) as TotpOptions['period'];
  const label = decodeURIComponent(url.pathname.slice(1));
  return { secret, issuer: url.searchParams.get('issuer') ?? label.split(':')[0] ?? '', account: label.includes(':') ? label.slice(label.indexOf(':') + 1) : label, algorithm, digits, period };
}

export type SecretImportFormat = 'bitwarden-json' | 'bitwarden-csv' | 'onepassword-csv' | 'browser-csv' | 'firefox-csv' | 'keepass-csv' | 'keepass-xml' | 'env';
const emptyLogin = (name: string, username = '', password = '', url = '', notes = '', folder = ''): SecretEntry => ({ type: 'login', name: name || 'Imported login', folder, tags: [], favorite: false, notes, usernames: username ? [username] : [], password, urls: url ? [{ url, matchRule: 'domain' }] : [], totpSecret: '', totpAlgorithm: 'SHA1', totpDigits: 6, totpPeriod: 30, customFields: [] });
function parseCsv(source: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let field = ''; let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) { if (ch === '"' && source[i + 1] === '"') { field += '"'; i++; } else if (ch === '"') quoted = false; else field += ch; }
    else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && source[i + 1] === '\n') i++; row.push(field); if (row.some((part) => part.length)) rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  row.push(field); if (row.some((part) => part.length)) rows.push(row);
  return rows;
}
const headerKey = (v: string) => v.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
function recordsFromCsv(source: string) {
  const rows = parseCsv(source); if (rows.length < 2) return [];
  const headers = rows[0].map(headerKey);
  return rows.slice(1).map((row) => Object.fromEntries(headers.map((key, i) => [key, row[i] ?? ''])));
}
function field(record: Record<string, string>, ...keys: string[]) { for (const key of keys) { const found = record[headerKey(key)]; if (found !== undefined && found !== '') return found; } return ''; }
function csvLogins(source: string, mode: SecretImportFormat): SecretEntry[] {
  return recordsFromCsv(source).map((r) => {
    const name = field(r, 'name', 'title', 'website', 'site');
    const user = field(r, 'login_username', 'username', 'user name', 'login');
    const pass = field(r, 'login_password', 'password', 'pass');
    const url = field(r, 'login_uri', 'url', 'website', 'web address');
    const notes = field(r, 'notes', 'note');
    const folder = field(r, 'folder', 'group');
    if (mode === 'bitwarden-csv') return emptyLogin(name, user, pass, url, notes, folder);
    return emptyLogin(name || url, user, pass, url, notes, folder);
  }).filter((entry) => Boolean(entry.name || (entry.type === 'login' && (entry.usernames.length || entry.password))));
}
function xmlText(value: string) { return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n))).replace(/&#x([\da-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16))); }
function keepassXml(source: string): SecretEntry[] {
  const entries: SecretEntry[] = [];
  for (const match of source.matchAll(/<Entry\b[^>]*>([\s\S]*?)<\/Entry>/gi)) {
    const data: Record<string, string> = {};
    for (const pair of match[1].matchAll(/<String\b[^>]*>\s*<Key>([\s\S]*?)<\/Key>\s*<Value\b[^>]*>([\s\S]*?)<\/Value>\s*<\/String>/gi)) data[xmlText(pair[1]).trim().toLowerCase()] = xmlText(pair[2]);
    entries.push(emptyLogin(data.title ?? '', data.username ?? '', data.password ?? '', data.url ?? '', data.notes ?? '', ''));
  }
  return entries.filter((entry) => entry.name || (entry.type === 'login' && entry.password));
}
function envPairs(source: string) {
  const pairs: SecretPair[] = [];
  for (const line of source.split(/\r?\n/)) {
    const text = line.trim(); if (!text || text.startsWith('#') || /^export\s+/i.test(text) && !text.includes('=')) continue;
    const split = text.replace(/^export\s+/i, '').indexOf('='); if (split <= 0) continue;
    const label = text.replace(/^export\s+/i, '').slice(0, split).trim();
    let value = text.replace(/^export\s+/i, '').slice(split + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (label) pairs.push({ label: label.slice(0, 200), value: value.slice(0, 16_000) });
  }
  return pairs;
}
export function parseSecretImport(format: SecretImportFormat | string, source: string, envMode: 'bundle' | 'per-variable' = 'bundle'): SecretEntry[] {
  if (typeof source !== 'string' || source.length > 10_000_000) throw new Error('Import file is too large.');
  if (format === 'bitwarden-json') {
    let parsed: { items?: unknown[] } | unknown[];
    try { parsed = JSON.parse(source); } catch { throw new Error('This import file is not valid JSON.'); }
    const values = Array.isArray(parsed) ? parsed : Array.isArray(parsed.items) ? parsed.items : [];
    return values.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const v = item as Record<string, unknown>; const login = (v.login && typeof v.login === 'object' ? v.login : {}) as Record<string, unknown>;
      const urls = Array.isArray(login.uris) ? login.uris.map((u) => typeof u === 'string' ? u : (u as { uri?: string })?.uri ?? '').filter(Boolean) : [];
      return [{ ...emptyLogin(str(v.name) || 'Imported login', str(login.username), str(login.password), urls[0] ?? '', str(v.notes)), ...(Array.isArray(v.fields) ? { customFields: v.fields.filter((f) => f && typeof f === 'object').map((f) => { const x = f as Record<string, unknown>; return { label: str(x.name), value: str(x.value), type: x.type === 1 ? 'hidden' as const : 'text' as const }; }) } : {}) }];
    });
  }
  if (format === 'bitwarden-csv' || format === 'onepassword-csv' || format === 'browser-csv' || format === 'firefox-csv' || format === 'keepass-csv') return csvLogins(source, format);
  if (format === 'keepass-xml') return keepassXml(source);
  if (format === 'env') {
    const pairs = envPairs(source);
    if (envMode === 'per-variable') return pairs.map((pair) => ({ type: 'api_key', name: pair.label, folder: '', tags: [], favorite: false, notes: '', service: '', environment: 'custom', customEnvironment: 'Imported .env', pairs: [pair], scopes: [], createdOn: '', rotatedOn: '', expiresOn: '', docsUrl: '' }));
    return pairs.length ? [{ type: 'api_key', name: 'Imported .env bundle', folder: '', tags: [], favorite: false, notes: '', service: '', environment: 'custom', customEnvironment: 'Imported .env', pairs, scopes: [], createdOn: '', rotatedOn: '', expiresOn: '', docsUrl: '' }] : [];
  }
  throw new Error('Choose a supported import format.');
}

const identityOf = (entry: SecretEntry) => {
  const name = entry.name.trim().toLocaleLowerCase();
  if (entry.type === 'login') return `${entry.type}|${name}|${entry.usernames.join('|').trim().toLocaleLowerCase()}|${entry.urls.map((x) => x.url.trim().toLocaleLowerCase()).join('|')}`;
  return `${entry.type}|${name}`;
};
export function findSecretDuplicates(incoming: SecretEntry[], existing: SecretEntry[]): boolean[] {
  const known = new Set(existing.map(identityOf));
  return incoming.map((entry) => known.has(identityOf(entry)));
}
function searchText(entry: SecretEntry) {
  const fields: string[] = [entry.name, entry.folder, ...entry.tags, entry.notes];
  if (entry.type === 'login') fields.push(...entry.usernames, ...entry.urls.map((x) => x.url));
  if (entry.type === 'api_key') fields.push(entry.service, ...entry.scopes);
  if (entry.type === 'ssh_key') fields.push(...entry.hosts, entry.publicKey, entry.fingerprint);
  if (entry.type === 'identity') fields.push(entry.legalName, entry.email, entry.phone);
  if (entry.type === 'wifi') fields.push(entry.ssid);
  if (entry.type === 'recovery_codes') fields.push(entry.service);
  return fields.join(' ').toLocaleLowerCase();
}
function editDistanceAtMostTwo(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i]; let rowMin = i;
    for (let j = 1; j <= b.length; j++) { curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); rowMin = Math.min(rowMin, curr[j]); }
    if (rowMin > 2) return false;
    prev = curr;
  }
  return prev[b.length] <= 2;
}
export function searchSecretEntries<T extends { entry: SecretEntry }>(rows: T[], query: string): T[] {
  const tokens = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return rows;
  return rows.filter((row) => { const text = searchText(row.entry); const words = text.split(/[^a-z0-9@._-]+/).filter(Boolean); return tokens.every((token) => text.includes(token) || words.some((word) => editDistanceAtMostTwo(token, word))); });
}
export function analyzePasswordHealth(rows: Array<{ entry: SecretEntry; createdAt: number }>, nowMs = Date.now()) {
  const passwords = rows.flatMap((row) => row.entry.type === 'login' && row.entry.password ? [{ row, value: row.entry.password }] : []);
  const counts = new Map<string, number>(); for (const item of passwords) counts.set(item.value, (counts.get(item.value) ?? 0) + 1);
  const weak = passwords.filter(({ value }) => { const charset = (/[a-z]/.test(value) ? 26 : 0) + (/[A-Z]/.test(value) ? 26 : 0) + (/\d/.test(value) ? 10 : 0) + (/[^a-zA-Z0-9]/.test(value) ? 32 : 0); return passwordEntropyBits(value.length, Math.max(2, charset)) < 50; }).map(({ row }) => row);
  const reused = passwords.filter(({ value }) => (counts.get(value) ?? 0) > 1).map(({ row }) => row);
  const old = passwords.filter(({ row }) => nowMs - row.createdAt > 365 * 86_400_000).map(({ row }) => row);
  const noTotp = passwords.filter(({ row }) => row.entry.type === 'login' && !row.entry.totpSecret.trim()).map(({ row }) => row);
  const expiringApiKeys = rows.filter(({ entry }) => entry.type === 'api_key' && entry.expiresOn && Number.isFinite(Date.parse(entry.expiresOn)) && Date.parse(entry.expiresOn) < nowMs + 30 * 86_400_000);
  return { weak, reused, old, noTotp, expiringApiKeys };
}