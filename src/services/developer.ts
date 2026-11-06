import { del, get, post } from './api';
import { b64u, exportRaw, randomBytes } from './vault';

export interface ApiKeyItem {
  id: string;
  name: string;
  prefix: string;
  permissions: 'full' | 'read' | 'write';
  createdAt: number;
  lastUsedAt: number | null;
  revoked: boolean;
}

export interface CreatedApiKeyResult {
  ok: boolean;
  apiKey: string;
  key: ApiKeyItem;
}

/** Wraps raw vault key using the secret API key so the server can decrypt media only when given this API key */
export async function createApiKeyVaultEnvelope(vaultKey: CryptoKey, apiKey: string): Promise<string> {
  const enc = new TextEncoder();
  const rawVault = await exportRaw(vaultKey);
  const base = await crypto.subtle.importKey('raw', enc.encode(apiKey), 'HKDF', false, ['deriveKey']);
  const wrappingKey = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('moments-api-vault-wrap') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrappingKey, rawVault);
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv);
  out.set(new Uint8Array(ct), 12);
  return b64u(out);
}

export async function fetchApiKeys(): Promise<ApiKeyItem[]> {
  const res = await get<{ keys: ApiKeyItem[] }>('/developer/keys');
  return res.keys;
}

export async function createApiKey(name: string, permissions: 'full' | 'read' | 'write', vaultKey: CryptoKey): Promise<CreatedApiKeyResult> {
  // Pre-generate the random API key client-side so we can encrypt the vault key with it
  const rawBytes = randomBytes(24);
  const apiKey = `mom_live_${b64u(rawBytes)}`;
  const vaultKeyEnc = await createApiKeyVaultEnvelope(vaultKey, apiKey);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(apiKey)));
  const keyHash = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');

  const res = await post<Omit<CreatedApiKeyResult, 'apiKey'>>('/developer/keys', {
    name,
    permissions,
    vaultKeyEnc,
    keyHash,
    keyPrefix: apiKey.slice(0, 14),
  });

  return {
    ...res,
    apiKey, // Return full secret key to user
  };
}

export async function revokeApiKey(id: string): Promise<void> {
  await del(`/developer/keys/${id}`);
}
