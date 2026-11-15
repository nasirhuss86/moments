import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startCloudTransferPool } from './cloud-transfers.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runMockTransfer(transfer, initialFiles = []) {
  const state = {
    transfer, files: initialFiles.map((file) => ({ ...file, status: file.status || 'queued', attempts: 0, doneBytes: 0 })),
    claimed: false, finished: false, keyRevoked: false, listed: [], uploadedNames: [], downloads: new Map(),
    momentsReads: 0, createdAlbums: 0, rateLimited: false,
  };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url || '/', 'http://localhost');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const json = () => raw.length ? JSON.parse(raw.toString()) : {};
    const send = (status, value, headers = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(value === null ? '' : JSON.stringify(value));
    };
    const internal = /^\/api\/automations\/runner\/cloud\/([^/]+)(?:\/(.*))?$/.exec(url.pathname);
    if (internal) {
      const suffix = internal[2] || (internal[1] === 'next' ? 'next' : '');
      if (suffix === 'next') {
        if (state.claimed || state.finished) return send(200, { transfer: null });
        state.claimed = true;
        return send(200, { transfer: { ...state.transfer, runnerState: state.transfer.runnerState || null } });
      }
      if (suffix === 'key') return send(200, { apiKey: 'mom_live_mock_api_key' });
      if (suffix === 'token') return send(200, { accessToken: 'mock-provider-token' });
      if (suffix === 'heartbeat') return send(200, { state: 'running' });
      if (suffix === 'state') return send(200, { ok: true });
      if (suffix === 'files' && request.method === 'POST') {
        for (const file of json().files || []) {
          if (!state.files.some((entry) => entry.remoteRef === file.remoteRef)) {
            state.files.push({ id: 'tf_' + (state.files.length + 1), remoteRef: file.remoteRef, metadata: file.metadata, size: file.metadata.size || 0, status: 'queued', attempts: 0, doneBytes: 0 });
          }
        }
        return send(200, { ok: true });
      }
      if (suffix === 'files') return send(200, { files: state.files.filter((file) => file.status === 'queued').slice(0, 1) });
      const progress = /^files\/([^/]+)\/progress$/.exec(suffix);
      if (progress) {
        const file = state.files.find((entry) => entry.id === progress[1]);
        if (!file) return send(404, { error: 'missing file' });
        Object.assign(file, json());
        return send(200, { state: 'running' });
      }
      if (suffix === 'finish') {
        state.finished = true;
        state.keyRevoked = true;
        return send(200, { ok: true, status: 'complete' });
      }
      if (suffix === 'fail') return send(200, { ok: true });
      return send(404, { error: 'unknown runner route: ' + suffix });
    }

    if (url.pathname === '/api/v1/albums' && request.method === 'POST') {
      state.createdAlbums++;
      return send(200, { id: 'album-mock-' + state.createdAlbums });
    }
    if (url.pathname === '/api/v1/uploads/init') {
      const id = 'moments-item-' + (state.uploadedNames.length + 1);
      state.uploadedNames.push(json().name);
      return send(200, { id });
    }
    if (/^\/api\/v1\/uploads\/[^/]+\/(?:\d+|complete)$/.test(url.pathname)) return send(200, {});
    if (url.pathname.startsWith('/api/v1/media/')) {
      state.momentsReads++;
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': '5' });
      return response.end(Buffer.from('media'));
    }

    if (url.pathname === '/drive/v3/files' && request.method === 'GET') {
      const query = url.searchParams.get('q') || '';
      if (query.includes("'folder' in parents")) return send(200, { files: [
        { id: 'f2', name: 'photo.jpg', mimeType: 'image/jpeg', size: '5', modifiedTime: '2026-01-02T00:00:00Z' },
      ] });
      if (query.includes("'root' in parents")) {
        if (url.searchParams.get('pageToken') === 'root-page-2') return send(200, { files: [
          { id: 'f3', name: 'notes.txt', mimeType: 'text/plain', size: '5', modifiedTime: '2026-01-03T00:00:00Z' },
        ] });
        if (transfer.direction === 'export') return send(200, { files: [
          { id: 'existing', name: 'report.pdf', mimeType: 'application/pdf', size: '7' },
        ] });
        return send(200, { nextPageToken: 'root-page-2', files: [
          { id: 'folder', name: 'Trips', mimeType: 'application/vnd.google-apps.folder' },
          { id: 'f1', name: 'report.pdf', mimeType: 'application/pdf', size: '5', modifiedTime: '2026-01-01T00:00:00Z' },
        ] });
      }
      return send(200, { files: [] });
    }
    const download = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (download && url.searchParams.get('alt') === 'media') {
      const id = decodeURIComponent(download[1]);
      state.downloads.set(id, (state.downloads.get(id) || 0) + 1);
      if (id === 'f1' && !state.rateLimited) {
        state.rateLimited = true;
        return send(429, { error: { message: 'rate limited' } }, { 'retry-after': '0' });
      }
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': '5' });
      return response.end(Buffer.from('media'));
    }
    if (url.pathname === '/upload/drive/v3/files' && request.method === 'POST') {
      state.uploadedNames.push(json().name);
      const location = 'http://127.0.0.1:' + server.address().port + '/upload-session/1';
      return send(200, null, { location });
    }
    if (url.pathname === '/upload-session/1' && request.method === 'PUT') return send(200, { id: 'provider-file' });
    return send(404, { error: 'unhandled mock request: ' + request.method + ' ' + url.pathname });
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname.endsWith('googleapis.com')) return nativeFetch(origin + url.pathname + url.search, init);
    return nativeFetch(input, init);
  };
  const dataDir = await mkdtemp(join(tmpdir(), 'moments-cloud-transfer-'));
  const pool = startCloudTransferPool({ apiUrl: origin, runnerToken: 'runner-token', runnerId: 'test-runner', dataDir, pollMs: 1000 });
  try {
    const deadline = Date.now() + 15_000;
    while (!state.finished && Date.now() < deadline) await wait(25);
    assert.equal(state.finished, true, 'runner should finish the mock transfer');
    await wait(25);
    pool.stop();
    await wait(1050);
    return state;
  } finally {
    pool.stop();
    globalThis.fetch = nativeFetch;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  }
}

test('Azure pool imports a paginated drive, retries 429, and revokes its key', async () => {
  const state = await runMockTransfer({
    id: 'import-test', provider: 'google', direction: 'import', scope: 'full',
    selection: [], options: { fileTypeFilter: 'all', foldersToAlbums: true, keepOriginalDates: true, skipDuplicates: false },
  });
  assert.equal(state.files.length, 3);
  assert.ok(state.files.every((file) => file.status === 'complete'));
  assert.equal(state.downloads.get('f1'), 2, '429 response is retried after Retry-After');
  assert.equal(state.downloads.get('f2'), 1);
  assert.equal(state.downloads.get('f3'), 1);
  assert.deepEqual(state.uploadedNames, ['report.pdf', 'notes.txt', 'photo.jpg']);
  assert.equal(state.createdAlbums, 1, 'folder imports create a Moments album');
  assert.equal(state.keyRevoked, true);
});

test('Azure pool resumes only queued files and renames export conflicts', async () => {
  const state = await runMockTransfer({
    id: 'export-test', provider: 'google', direction: 'export', scope: 'selected',
    selection: [], runnerState: { enumerationComplete: true },
    options: { conflictPolicy: 'rename', albumsToFolders: false },
  }, [
    { id: 'already-done', remoteRef: 'old-item', metadata: { name: 'old.txt' }, size: 5, status: 'complete' },
    { id: 'queued-export', remoteRef: 'library-item', metadata: { name: 'report.pdf', mimeType: 'application/pdf', size: 5 }, size: 5, status: 'queued' },
  ]);
  assert.equal(state.downloads.size, 0, 'completed files are not fetched from the provider again after a runner restart');
  assert.equal(state.momentsReads, 1, 'only the queued export is read from Moments');
  assert.ok(state.uploadedNames.includes('report (2).pdf'), 'a name collision is resolved before upload');
  assert.equal(state.files.find((file) => file.id === 'already-done').status, 'complete');
  assert.equal(state.files.find((file) => file.id === 'queued-export').status, 'complete');
  assert.equal(state.keyRevoked, true);
});
