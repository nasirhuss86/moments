/**
 * Moments API client for the background worker. Authenticates with the device session token
 * (`Authorization: Bearer`), never with cookies, and sends the app header the API requires.
 */

export const API_BASE: string = import.meta.env.VITE_EXT_API_BASE;

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let deviceToken: string | null = null;
export const setDeviceToken = (token: string | null) => { deviceToken = token; };

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers = new Headers({ 'x-moments': '1' });
  if (deviceToken) headers.set('authorization', `Bearer ${deviceToken}`);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: 'omit',
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'Can’t reach Moments. Check your connection.');
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string; code?: string }) | null;
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data?.code);
  return data as T;
}
