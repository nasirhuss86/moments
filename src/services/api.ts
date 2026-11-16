export class ApiError extends Error {
  status: number;
  /** Machine-readable reason from the server, e.g. `step_up_required` or `totp_required`. */
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Opts = Omit<RequestInit, 'body'> & { body?: unknown; raw?: BodyInit; signal?: AbortSignal };

// --- Step-up (Phase 6.4) ----------------------------------------------------------------------
// A short-lived token proving the password was just re-entered. Memory only; sent with every
// request while valid. The server ignores it except on dangerous actions.
let stepUp: { token: string; expiresAt: number } | null = null;
let stepUpPrompt: (() => Promise<boolean>) | null = null;
export const setStepUpToken = (value: { token: string; expiresAt: number } | null) => { stepUp = value; };
export const registerStepUpPrompt = (prompt: () => Promise<boolean>) => { stepUpPrompt = prompt; };

/** JSON API client. Sends the session cookie and the app header that guards against cross-site requests. */
export async function api<T = unknown>(path: string, opts: Opts = {}, retried = false): Promise<T> {
  const headers = new Headers(opts.headers);
  headers.set('x-moments', '1');
  if (stepUp && stepUp.expiresAt > Date.now() + 2_000) headers.set('x-step-up', stepUp.token);
  let body: BodyInit | undefined = opts.raw;
  if (opts.body !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...opts, headers, body, credentials: 'same-origin' });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'Can’t reach Moments. Check your connection.');
  }
  if (!res.ok) {
    let message = res.statusText || 'Request failed';
    let code: string | undefined;
    try {
      const data = (await res.json()) as { error?: string; code?: string };
      message = data.error ?? message;
      code = data.code;
    } catch {
      /* not JSON */
    }
    // Dangerous action: ask for the password once, then retry. JSON bodies only (streams can't be resent).
    if (res.status === 403 && code === 'step_up_required' && !retried && stepUpPrompt && !(opts.raw instanceof ReadableStream)) {
      stepUp = null;
      if (await stepUpPrompt()) return api<T>(path, opts, true);
      throw new ApiError(403, 'Cancelled. Nothing was changed.', code);
    }
    throw new ApiError(res.status, message, code);
  }
  return (res.headers.get('content-type')?.includes('json') ? res.json() : res.arrayBuffer()) as Promise<T>;
}

export const get = <T>(path: string, signal?: AbortSignal) => api<T>(path, { signal });
export const post = <T>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body ?? {} });
export const patch = <T>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body });
export const put = <T>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body });
export const del = <T>(path: string) => api<T>(path, { method: 'DELETE' });
