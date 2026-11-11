import type { SecretCipherRow, SecretEntry } from './secrets';
import { createSecretEnvelope, updateSecretCiphertext } from './secrets';

export interface SecretRecord extends SecretCipherRow { revision: number; createdAt: number; updatedAt: number; deletedAt: number | null }
export class SecretConflictError extends Error {
  current: SecretRecord;
  constructor(current: SecretRecord) { super('This entry changed on another device.'); this.name = 'SecretConflictError'; this.current = current; }
}

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const headers = new Headers({ 'x-moments': '1' });
  if (body !== undefined) headers.set('content-type', 'application/json');
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { method, headers, credentials: 'same-origin', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    throw new Error('Can’t reach Moments. Check your connection.');
  }
  const data = await response.json().catch(() => null) as { error?: string; current?: SecretRecord } | T | null;
  if (!response.ok) {
    if (response.status === 409 && data && typeof data === 'object' && 'current' in data && data.current) throw new SecretConflictError(data.current);
    const message = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string' ? data.error : 'Secure Vault request failed.';
    throw new Error(message);
  }
  return data as T;
}

export async function loadSecretRecords(trash = false): Promise<SecretRecord[]> {
  const rows: SecretRecord[] = [];
  let cursor = '';
  do {
    const params = new URLSearchParams({ limit: '200' });
    if (trash) params.set('trash', '1');
    if (cursor) params.set('cursor', cursor);
    const page = await request<{ secrets: SecretRecord[]; next: string | null }>(`/secrets?${params}`);
    rows.push(...page.secrets);
    cursor = page.next ?? '';
  } while (cursor);
  return rows;
}
export const fetchSecretRecord = (id: string) => request<{ secret: SecretRecord }>(`/secrets/${encodeURIComponent(id)}`).then((r) => r.secret);
export async function createSecretRecord(id: string, entry: SecretEntry, secureKey: CryptoKey) {
  const envelope = await createSecretEnvelope(id, entry, secureKey);
  const result = await request<{ secret: SecretRecord }>('/secrets', 'POST', { id, ...envelope });
  return result.secret;
}
export async function updateSecretRecord(current: SecretRecord, entry: SecretEntry, secureKey: CryptoKey) {
  const encData = await updateSecretCiphertext(current.id, entry, current.wrappedKey, secureKey);
  const result = await request<{ secret: SecretRecord }>(`/secrets/${encodeURIComponent(current.id)}`, 'PATCH', { revision: current.revision, encData });
  return result.secret;
}
export async function trashSecretRecord(current: SecretRecord) {
  const result = await request<{ secret: SecretRecord }>(`/secrets/${encodeURIComponent(current.id)}`, 'DELETE', { revision: current.revision });
  return result.secret;
}
export async function restoreSecretRecord(current: SecretRecord) {
  const result = await request<{ secret: SecretRecord }>(`/secrets/${encodeURIComponent(current.id)}/restore`, 'POST', { revision: current.revision });
  return result.secret;
}
export const fetchSecretVersions = (id: string) => request<{ versions: Array<{ revision: number; encData: string; createdAt: number }> }>(`/secrets/${encodeURIComponent(id)}/versions`).then((r) => r.versions);