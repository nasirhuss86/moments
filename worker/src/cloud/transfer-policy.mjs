export function failureTransition(attempts, maxAttempts = 5) {
  const next = Math.max(0, Math.trunc(Number(attempts) || 0)) + 1;
  return { status: next >= maxAttempts ? 'failed' : 'queued', attempts: next };
}

export function progressTransition(file, input) {
  const currentSize = Math.max(0, Number(file.size) || 0);
  const reportedSize = Math.max(0, Number(input.size) || 0);
  const size = Math.max(currentSize, reportedSize);
  const doneBytes = Math.max(Math.max(0, Number(file.doneBytes) || 0), Math.min(size, Math.max(0, Number(input.doneBytes) || 0)));
  return { size, doneBytes };
}

export function summarizeFileStats(stats) {
  const total = Math.max(0, Number(stats.total) || 0);
  const failed = Math.max(0, Number(stats.failed) || 0);
  return {
    total, failed, done: Math.max(0, Number(stats.done) || 0),
    bytes: Math.max(0, Number(stats.bytes) || 0), doneBytes: Math.max(0, Number(stats.doneBytes) || 0),
    status: failed ? 'failed' : 'complete',
  };
}

export function summarizeFiles(files) {
  return summarizeFileStats({
    total: files.length,
    failed: files.filter((file) => file.status === 'failed').length,
    done: files.filter((file) => file.status === 'complete' || file.status === 'skipped').length,
    bytes: files.reduce((sum, file) => sum + (Number(file.size) || 0), 0),
    doneBytes: files.reduce((sum, file) => sum + (Number(file.doneBytes) || 0), 0),
  });
}
const encoder = new TextEncoder();

export async function duplicateSignature(file) {
  const name = String(file.name || '').normalize('NFKC').trim().toLocaleLowerCase();
  const size = Math.max(0, Number(file.size) || 0);
  const rawDate = file.modifiedTime ? String(file.modifiedTime) : '';
  const parsed = rawDate ? Date.parse(rawDate) : NaN;
  const modifiedTime = Number.isFinite(parsed) ? new Date(parsed).toISOString() : rawDate;
  const input = encoder.encode(name + String.fromCharCode(0) + size + String.fromCharCode(0) + modifiedTime);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function isRetryable(status, attempt, maxAttempts = 5) {
  const code = Number(status);
  return attempt < maxAttempts - 1 && (code === 429 || code >= 500);
}

export function retryDelay(error, attempt, now = Date.now()) {
  const raw = error?.retryAfter;
  const seconds = raw ? Number(raw) : NaN;
  const dateDelay = raw && !Number.isFinite(seconds) ? Date.parse(raw) - now : NaN;
  const requested = Number.isFinite(seconds) ? seconds * 1000 : dateDelay;
  return Math.max(500, Math.min(60_000, Number.isFinite(requested) && requested > 0 ? requested : 1000 * (2 ** attempt)));
}