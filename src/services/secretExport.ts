import { b64u, fromB64u, randomBytes } from './vault.ts';
import { validateSecretEntry, type SecretEntry } from './secrets.ts';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
const ITERATIONS = 600_000;
const AAD = 'moments-secrets-export-v1';

async function exportKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const material = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export function validateExportPassword(mode: 'encrypted' | 'csv', password: string, confirmation: string): string | null {
  if (!password) return mode === 'csv' ? 'Enter your Moments account password.' : 'Choose an export password.';
  if (password.length > 1024) return 'The password is too long.';
  if (mode === 'encrypted' && password.length < 10) return 'Use at least 10 characters for the export password.';
  if (mode === 'encrypted' && password !== confirmation) return 'The passwords do not match.';
  return null;
}
export async function encryptSecretsExport(entries: SecretEntry[], password: string): Promise<string> {
  if (!password || password.length > 1024) throw new Error('Choose an export password.');
  if (entries.length > 20_000) throw new Error('There are too many entries for one export file.');
  const salt = randomBytes(16);
  const key = await exportKey(password, salt, ITERATIONS);
  const iv = randomBytes(12);
  const plaintext = enc.encode(JSON.stringify({ schema: 1, entries }));
  try {
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(AAD) }, key, plaintext));
    const packed = new Uint8Array(iv.length + encrypted.length);
    packed.set(iv); packed.set(encrypted, iv.length);
    return JSON.stringify({ format: 'moments-secrets', version: 1, kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: b64u(salt), ciphertext: b64u(packed) });
  } finally { plaintext.fill(0); }
}

export async function decryptSecretsExport(source: string, password: string): Promise<SecretEntry[]> {
  if (source.length > 128_000_000) throw new Error('This export file is too large.');
  let parsed: unknown;
  try { parsed = JSON.parse(source); } catch { throw new Error('This is not a valid Moments secrets export.'); }
  if (!parsed || typeof parsed !== 'object') throw new Error('This is not a valid Moments secrets export.');
  const file = parsed as Record<string, unknown>;
  if (file.format !== 'moments-secrets' || file.version !== 1 || file.kdf !== 'PBKDF2-SHA256' || typeof file.salt !== 'string' || typeof file.ciphertext !== 'string') throw new Error('This Moments export format is not supported.');
  const iterations = Number(file.iterations);
  if (!Number.isInteger(iterations) || iterations < 310_000 || iterations > 2_000_000 || file.ciphertext.length > 128_000_000) throw new Error('This Moments export has invalid encryption settings.');
  let plaintext: ArrayBuffer | null = null;
  try {
    const salt = fromB64u(file.salt);
    if (salt.length !== 16) throw new Error('bad salt');
    const packed = fromB64u(file.ciphertext);
    if (packed.length < 28) throw new Error('bad ciphertext');
    const key = await exportKey(password, salt, iterations);
    plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: packed.subarray(0, 12), additionalData: enc.encode(AAD) }, key, packed.subarray(12));
    const data = JSON.parse(dec.decode(plaintext)) as { schema?: unknown; entries?: unknown };
    if (data.schema !== 1 || !Array.isArray(data.entries) || data.entries.length > 20_000) throw new Error('bad payload');
    const entries = data.entries.map(validateSecretEntry);
    if (entries.some((entry) => !entry)) throw new Error('bad entry');
    return entries as SecretEntry[];
  } catch {
    throw new Error('Could not decrypt this export. Check the export password or file.');
  } finally {
    if (plaintext) new Uint8Array(plaintext).fill(0);
  }
}

function csvCell(value: string) { return `"${value.replace(/"/g, '""')}"`; }
export function secretsToCsv(entries: SecretEntry[]) {
  return ['type,name,data', ...entries.map((entry) => [entry.type, entry.name, JSON.stringify(entry)].map(csvCell).join(','))].join('\r\n');
}