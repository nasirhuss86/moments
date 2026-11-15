import { createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rm } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { basename, join } from 'node:path';
import { randomBytes, webcrypto } from 'node:crypto';
import { createCloudProviderAdapter, matchesCloudFileType } from '../worker/src/cloud/providers.mjs';
import { duplicateSignature, isRetryable, retryDelay } from './cloud-transfer-policy.mjs';

const PART_SIZE = 16 * 1024 * 1024;
const PROVIDER_CHUNK = 10 * 1024 * 1024;
const RETRIES = 5;
const encoder = new TextEncoder();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const b64u = (bytes) => Buffer.from(bytes).toString('base64url');

function mimeFor(name, fallback = '') {
  const ext = name.toLowerCase().split('.').at(-1);
  const map = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic',
    mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', mp3: 'audio/mpeg',
    wav: 'audio/wav', pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', txt: 'text/plain', csv: 'text/csv',
  };
  return fallback && fallback !== 'application/octet-stream' ? fallback : map[ext] || 'application/octet-stream';
}
async function withBackoff(run, context) {
  for (let attempt = 0; ; attempt++) {
    try { return await run(); }
    catch (error) {
      const status = Number(error?.status);
      if (!isRetryable(status, attempt, RETRIES)) throw error;
      console.warn(context + ' transient provider/API error ' + status + '; retry ' + (attempt + 1) + '/' + RETRIES);
      await sleep(retryDelay(error, attempt));
    }
  }
}
function cleanName(value) {
  return basename(String(value || 'cloud-file').replaceAll('\\', '/')).replace(/[<>:"|?*\x00-\x1f]/g, '_').slice(0, 240) || 'cloud-file';
}
async function aes(rawKey, value, aad) {
  const key = await webcrypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = randomBytes(12);
  const encrypted = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(aad) }, key, value));
  const result = new Uint8Array(iv.length + encrypted.length);
  result.set(iv);
  result.set(encrypted, iv.length);
  return result;
}

export function startCloudTransferPool({ apiUrl, runnerToken, runnerId, dataDir, pollMs = 5000 }) {
  const root = join(dataDir, 'cloud-transfers');
  const active = new Set();
  let stopped = false;
  void mkdir(root, { recursive: true, mode: 0o700 });

  const internal = async (path, options = {}) => {
    const response = await fetch(apiUrl.replace(/\/$/, '') + '/api' + path, {
      ...options,
      headers: {
        'x-moments': '1',
        'x-automation-runner-token': runnerToken,
        'x-automation-runner-id': runnerId,
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...options.headers,
      },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error || 'Moments returned ' + response.status);
      error.status = response.status;
      throw error;
    }
    return payload;
  };

  const api = async (path, apiKey, options = {}) => {
    const response = await fetch(apiUrl.replace(/\/$/, '') + '/api/v1' + path, {
      ...options,
      headers: {
        authorization: 'Bearer ' + apiKey,
        ...(options.body === undefined || options.headers?.['content-type'] === 'application/octet-stream' ? {} : { 'content-type': 'application/json' }),
        ...options.headers,
      },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error || 'Moments API returned ' + response.status);
      error.status = response.status;
      throw error;
    }
    return payload;
  };

  async function providerToken(id) {
    return (await internal('/automations/runner/cloud/' + id + '/token')).accessToken;
  }
  async function report(id, fileId, data) {
    const result = await internal('/automations/runner/cloud/' + id + '/files/' + fileId + '/progress', {
      method: 'POST', body: JSON.stringify(data),
    });
    if (result.state !== 'running') throw new Error('Transfer paused or cancelled');
    return result;
  }
  async function setState(id, state) {
    await internal('/automations/runner/cloud/' + id + '/state', { method: 'POST', body: JSON.stringify({ state }) });
  }
  async function saveStream(response, target, maxBytes = Infinity, onProgress = () => {}) {
    if (!response.body) throw new Error('Provider returned an empty file stream');
    const declared = Number(response.headers.get('content-length') || 0);
    const limitError = (size) => Object.assign(new Error('Google Workspace export exceeds the 10 MB Drive export limit'), { size });
    if (declared && declared > maxBytes) throw limitError(declared);
    let received = 0;
    const limiter = new Transform({
      transform(chunk, _encoding, callback) {
        received += chunk.length;
        if (received > maxBytes) return callback(limitError(declared || received));
        Promise.resolve(onProgress(received, declared || undefined)).then(() => callback(null, chunk), callback);
      },
    });
    await pipeline(Readable.fromWeb(response.body), limiter, createWriteStream(target, { flags: 'w', mode: 0o600 }));
    return received;
  }

  async function uploadImported({ transfer, file, localPath, name, mimeType, apiKey, albumId, size, modifiedTime }) {
    if (!size) throw new Error('Empty files are not supported by the Moments upload API');
    const rawItemKey = randomBytes(32);

    const metadata = {
      fileName: name, title: name.replace(/\.[^.]+$/, ''), mimeType, size, createdAt: Date.now(), sourceModifiedAt: modifiedTime || undefined,
      ...(transfer.options.keepOriginalDates && modifiedTime ? { takenAt: modifiedTime } : {}),
      ...(transfer.options.foldersToAlbums && file.metadata.folderPath ? { folder: file.metadata.folderPath } : {}),
    };
    const encMeta = b64u(await aes(rawItemKey, encoder.encode(JSON.stringify(metadata)), 'meta'));
    let albumIdForUpload = albumId;
    const init = await withBackoff(() => api('/uploads/init', apiKey, {
      method: 'POST',
      body: JSON.stringify({
        name, mimeType, size, rawItemKey: b64u(rawItemKey), encMeta,
        parts: { thumb: 0, preview: 0, orig: Math.max(1, Math.ceil(size / PART_SIZE)) },
        ...(albumIdForUpload ? { albumId: albumIdForUpload } : {}),
      }),
    }), 'Moments import init');
    const itemId = init.id;
    const handle = await open(localPath, 'r');
    let sent = 0;
    try {
      const count = Math.max(1, Math.ceil(size / PART_SIZE));
      for (let part = 0; part < count; part++) {
        const start = part * PART_SIZE;
        const length = Math.min(PART_SIZE, size - start);
        const plain = Buffer.allocUnsafe(length);
        const read = await handle.read(plain, 0, length, start);
        if (read.bytesRead !== length) throw new Error('Downloaded file changed while uploading');
        const encrypted = await aes(rawItemKey, plain, 'orig:' + part);
        const digest = await crypto.subtle.digest('SHA-256', encrypted);
        const sha = Buffer.from(digest).toString('hex');
        await withBackoff(() => api('/uploads/' + itemId + '/' + part, apiKey, {
          method: 'PUT', body: encrypted,
          headers: { 'content-type': 'application/octet-stream', 'x-content-sha256': sha },
        }), 'Moments import part');
        sent += length;
        await report(transfer.id, file.id, { doneBytes: sent, size });
      }
    } finally {
      await handle.close();
    }
    await withBackoff(() => api('/uploads/' + itemId + '/complete', apiKey, { method: 'POST', body: '{}' }), 'Moments import complete');
    return itemId;
  }

  async function scanFullDrive(transfer, adapter, rootState) {
    const stack = (transfer.selection || []).filter((item) => item.isFolder).map((folder) => ({
      id: folder.id, path: folder.path || folder.id, folderPath: folder.name, name: folder.name,
    }));
    if (!stack.length && transfer.scope === 'full') stack.push({ id: '', path: '', folderPath: '', name: '' });
    const visited = new Set();
    while (stack.length) {
      const folder = stack.pop();
      if (visited.has(folder.id || folder.path)) continue;
      visited.add(folder.id || folder.path);
      if (visited.size > 100_000) throw new Error('Cloud folder count exceeded the safety limit');
      let cursor = null;
      do {
        const token = await providerToken(transfer.id);
        const page = await withBackoff(() => adapter.listPage(token, { path: folder.path, cursor }), 'Provider list');
        const files = [];
        for (const item of page.items) {
          if (item.isFolder) {
            stack.push({
              id: item.id, path: transfer.provider === 'dropbox' ? item.path : item.id,
              folderPath: [folder.folderPath, item.name].filter(Boolean).join('/'), name: item.name,
            });
          } else if (matchesCloudFileType(item, transfer.options.fileTypeFilter)) {
            files.push({
              remoteRef: item.id,
              metadata: { ...item, folderPath: folder.folderPath || undefined },
            });
          }
        }
        for (let offset = 0; offset < files.length; offset += 200) {
          await internal('/automations/runner/cloud/' + transfer.id + '/files', {
            method: 'POST', body: JSON.stringify({ files: files.slice(offset, offset + 200) }),
          });
        }
        cursor = page.nextCursor;
        const heartbeat = await internal('/automations/runner/cloud/' + transfer.id + '/heartbeat', { method: 'POST', body: '{}' });
        if (heartbeat.state !== 'running') throw new Error('Transfer paused or cancelled');
      } while (cursor);
    }
    rootState.enumerationComplete = true;
    await setState(transfer.id, rootState);
  }

  async function listDestination(adapter, token, parentId) {
    const items = [];
    let cursor = null;
    do {
      const page = await withBackoff(() => adapter.listPage(token, { path: parentId || '', cursor }), 'Destination list');
      items.push(...page.items.filter((item) => !item.isFolder));
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  }

  async function executeFile(transfer, file, apiKey, state, tempDir, destinationCache) {
    const adapter = createCloudProviderAdapter(transfer.provider);
    let token = await providerToken(transfer.id);
    const rawName = file.metadata.name || file.metadata.fileName || 'cloud-file';
    let name = cleanName(rawName);
    let mimeType = mimeFor(name, file.metadata.mimeType);
    const sourceModified = file.metadata.modifiedTime || null;
    const localPath = join(tempDir, randomBytes(10).toString('hex') + '-' + name);

    if (transfer.direction === 'import') {
      const { response, exportInfo, maxBytes } = await withBackoff(() => adapter.download(token, {
        id: file.remoteRef, mimeType: file.metadata.mimeType, name: rawName,
      }), 'Provider download');
      if (exportInfo) {
        name += exportInfo.extension;
        mimeType = exportInfo.mimeType;
      }
      const size = await saveStream(response, localPath, maxBytes ?? Infinity, (received, declared) => report(transfer.id, file.id, { doneBytes: received, size: declared || file.size }));
      let albumId;
      if (transfer.options.foldersToAlbums && file.metadata.folderPath) {
        const albumName = file.metadata.folderPath.split('/')[0];
        state.albums ||= {};
        if (!state.albums[albumName]) {
          const result = await withBackoff(() => api('/albums', apiKey, {
            method: 'POST', body: JSON.stringify({ name: albumName }),
          }), 'Moments album create');
          state.albums[albumName] = result.id;
          await setState(transfer.id, state);
        }
        albumId = state.albums[albumName];
      }
      const itemId = await uploadImported({
        transfer, file, localPath, name, mimeType, apiKey, albumId, size, modifiedTime: sourceModified,
      });
      await report(transfer.id, file.id, { status: 'complete', itemId, size, doneBytes: size });
      return;
    }

    const response = await fetch(apiUrl.replace(/\/$/, '') + '/api/v1/media/' + encodeURIComponent(file.remoteRef), {
      headers: { Authorization: 'Bearer ' + apiKey },
    });
    if (!response.ok) {
      const error = new Error('Could not read the selected Moments file (HTTP ' + response.status + ')');
      error.status = response.status;
      throw error;
    }
    const size = await saveStream(response, localPath, Infinity, (received, declared) => report(transfer.id, file.id, { doneBytes: received, size: declared || file.size }));
    let parentId = '';
    if (transfer.options.albumsToFolders && file.metadata.albumName) {
      state.folders ||= {};
      const folderName = file.metadata.albumName;
      if (!state.folders[folderName]) {
        token = await providerToken(transfer.id);
        const created = await withBackoff(() => adapter.createFolder(token, { name: folderName }), 'Provider folder create');
        state.folders[folderName] = transfer.provider === 'dropbox' ? created.path : created.id;
        await setState(transfer.id, state);
      }
      parentId = state.folders[folderName];
    }
    token = await providerToken(transfer.id);
    let destinationFiles = destinationCache.get(parentId);
    if (!destinationFiles) {
      destinationFiles = await listDestination(adapter, token, parentId);
      destinationCache.set(parentId, destinationFiles);
    }
    let existing = destinationFiles.find((item) => item.name.toLowerCase() === name.toLowerCase()) || null;
    const conflict = transfer.options.conflictPolicy || 'rename';
    if (existing && conflict === 'skip') {
      await report(transfer.id, file.id, { status: 'skipped', size, doneBytes: size });
      return;
    }
    if (existing && conflict === 'rename') {
      const dot = name.lastIndexOf('.');
      const stem = dot > 0 ? name.slice(0, dot) : name;
      const extension = dot > 0 ? name.slice(dot) : '';
      let copy = 2;
      do { name = stem + ' (' + copy++ + ')' + extension; }
      while (destinationFiles.some((item) => item.name.toLowerCase() === name.toLowerCase()));
      existing = null;
    }
    const session = await withBackoff(() => adapter.createUploadSession(token, {
      name, size, parentId, remoteId: conflict === 'overwrite' ? (transfer.provider === 'dropbox' ? existing?.revision : existing?.id) : undefined,
      mimeType, conflict,
    }), 'Provider upload session');
    const handle = await open(localPath, 'r');
    try {
      let offset = 0;
      while (offset < size) {
        const length = Math.min(PROVIDER_CHUNK, size - offset);
        const bytes = Buffer.allocUnsafe(length);
        const read = await handle.read(bytes, 0, length, offset);
        if (read.bytesRead !== length) throw new Error('Export file changed while uploading');
        const result = await withBackoff(() => adapter.uploadChunk(token, session, bytes, {
          offset, total: size, name, parentId, final: offset + length >= size,
        }), 'Provider upload chunk');
        offset = Number(result.offset) || offset + length;
        await report(transfer.id, file.id, { doneBytes: offset, size });
      }
    } finally {
      await handle.close();
    }
    await report(transfer.id, file.id, { status: 'complete', size, doneBytes: size });
    if (!existing) destinationFiles.push({ name, id: name, size, mimeType, modifiedTime: null, parentId: parentId || null, isFolder: false });
  }

  async function runTransfer(transfer) {
    const dir = join(root, transfer.id.replace(/[^A-Za-z0-9_-]/g, '_'));
    await mkdir(dir, { recursive: true, mode: 0o700 });
    let state = transfer.runnerState || {};
    try {
      const auth = await internal('/automations/runner/cloud/' + transfer.id + '/key');
      const apiKey = auth.apiKey;
      const adapter = createCloudProviderAdapter(transfer.provider);
      const knownDuplicates = new Set(transfer.options.skipDuplicates ? (transfer.options.duplicateHashes || []) : []);
      const sourceDuplicates = new Set();
      const destinationCache = new Map();
      if (transfer.direction === 'import' && (transfer.scope === 'full' || (transfer.selection || []).some((item) => item.isFolder))) {
        if (!state.enumerationComplete) await scanFullDrive(transfer, adapter, state);
      }
      while (true) {
        const heartbeat = await internal('/automations/runner/cloud/' + transfer.id + '/heartbeat', { method: 'POST', body: '{}' });
        if (heartbeat.state !== 'running') break;
        const result = await internal('/automations/runner/cloud/' + transfer.id + '/files?limit=1');
        const file = result.files?.[0];
        if (!file) break;
        try {
          let signature = null;
          if (transfer.direction === 'import' && transfer.options.skipDuplicates) {
            signature = await duplicateSignature({
              name: file.metadata?.name, size: file.size,
              modifiedTime: file.metadata?.modifiedTime,
            });
            if (knownDuplicates.has(signature) || sourceDuplicates.has(signature)) {
              await report(transfer.id, file.id, { status: 'skipped', size: file.size, doneBytes: file.size, error: 'Duplicate name, size and modified date' });
              continue;
            }
          }
          await executeFile(transfer, file, apiKey, state, dir, destinationCache);
          if (signature) sourceDuplicates.add(signature);
        } catch (error) {
          if (/paused or cancelled/.test(error.message)) break;
          if (/10 MB Drive export limit/.test(error.message)) {
            console.info('[' + transfer.id + '] skipped ' + file.metadata?.name + ': ' + error.message);
            await report(transfer.id, file.id, { status: 'skipped', size: error.size || file.size, doneBytes: 0, error: error.message }).catch(() => {});
          } else {
            console.error('[' + transfer.id + '] file failed: ' + error.message);
            await report(transfer.id, file.id, { status: 'failed', error: String(error.message || 'Transfer failed').slice(0, 500) }).catch(() => {});
            const attempt = Number(file.attempts || 0) + 1;
            if (attempt < RETRIES) await sleep(Math.min(30_000, 1000 * (2 ** (attempt - 1))));
          }
        } finally {
          await rm(join(dir, basename(String(file.metadata?.name || file.id))), { force: true }).catch(() => {});
          for (const entry of await import('node:fs/promises').then((fs) => fs.readdir(dir)).catch(() => [])) {
            await rm(join(dir, entry), { force: true }).catch(() => {});
          }
        }
      }
      await internal('/automations/runner/cloud/' + transfer.id + '/finish', { method: 'POST', body: '{}' }).catch((error) => {
        if (error.status !== 409) throw error;
      });
    } catch (error) {
      if (/paused or cancelled/.test(error.message)) return;
      console.error('[' + transfer.id + '] runner failed: ' + error.message);
      await internal('/automations/runner/cloud/' + transfer.id + '/fail', {
        method: 'POST', body: JSON.stringify({ error: String(error.message || 'Cloud transfer failed').slice(0, 500) }),
      }).catch(() => {});
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function poll() {
    await mkdir(root, { recursive: true, mode: 0o700 });
    for (const entry of await readdir(root, { withFileTypes: true })) {
      await rm(join(root, entry.name), { recursive: true, force: true });
    }
    while (!stopped) {
      try {
        if (active.size < 2) {
          const result = await internal('/automations/runner/cloud/next?worker=azure');
          if (result.transfer) {
            const task = runTransfer(result.transfer).finally(() => active.delete(task));
            active.add(task);
            continue;
          }
        }
      } catch (error) {
        console.warn('Cloud transfer claim failed: ' + error.message);
      }
      await sleep(Math.max(1000, pollMs));
    }
  }
  void poll().catch((error) => console.error('Cloud transfer poll loop stopped: ' + error.message));
  return { stop: () => { stopped = true; } };
}
