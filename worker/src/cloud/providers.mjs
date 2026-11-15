const DRIVE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const DROPBOX_RPC = 'https://api.dropboxapi.com/2';
const DROPBOX_CONTENT = 'https://content.dropboxapi.com/2';
const GRAPH = 'https://graph.microsoft.com/v1.0';

const WORKSPACE_EXPORTS = new Map([
  ['application/vnd.google-apps.document', { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extension: '.docx' }],
  ['application/vnd.google-apps.spreadsheet', { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extension: '.xlsx' }],
  ['application/vnd.google-apps.presentation', { mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', extension: '.pptx' }],
]);

export function googleExportForMime(mimeType) {
  return WORKSPACE_EXPORTS.get(mimeType) ?? null;
}

export function matchesCloudFileType(item, filter) {
  if (!filter || filter === 'all') return true;
  const mime = item.mimeType || '';
  const name = item.name || '';
  if (filter === 'photos') return mime.startsWith('image/') || /\.(jpe?g|png|gif|webp|heic|heif|avif|bmp|tiff?)$/i.test(name);
  if (filter === 'videos') return mime.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi|m4v|mpeg|mpg)$/i.test(name);
  return /pdf|word|sheet|presentation|text|document|json|csv|rtf|opendocument/.test(mime) || /\.(pdf|docx?|xlsx?|pptx?|txt|md|csv|rtf|odt|ods|odp|json|xml)$/i.test(name);
}

export class ProviderHttpError extends Error {
  constructor(provider, response, payload = '') {
    const reason = payload && typeof payload === 'object' ? payload.error?.message ?? payload.error_description : payload;
    super(`${provider} request failed (HTTP ${response.status})${reason ? `: ${String(reason).slice(0, 240)}` : ''}`);
    this.name = 'ProviderHttpError';
    this.status = response.status;
    this.retryAfter = response.headers.get('retry-after');
    this.code = payload && typeof payload === 'object' ? payload.error?.code ?? payload.error : undefined;
  }
}

async function expectOk(provider, response) {
  if (response.ok || response.status === 308) return response;
  const type = response.headers.get('content-type') ?? '';
  let payload = '';
  try { payload = type.includes('json') ? await response.json() : (await response.text()).slice(0, 1000); } catch {}
  throw new ProviderHttpError(provider, response, payload);
}

function bearer(token, extra = {}) {
  return { Authorization: `Bearer ${token}`, ...extra };
}

function driveItem(row) {
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    mimeType: String(row.mimeType ?? 'application/octet-stream'),
    size: Number(row.size ?? 0),
    modifiedTime: row.modifiedTime ?? null,
    parentId: row.parents?.[0] ?? null,
    isFolder: row.mimeType === 'application/vnd.google-apps.folder',
  };
}

function dropboxItem(row) {
  return {
    id: String(row.id ?? row.path_lower ?? row.path_display ?? ''),
    name: String(row.name ?? ''),
    mimeType: row['.tag'] === 'folder' ? 'application/vnd.moments.folder' : 'application/octet-stream',
    size: Number(row.size ?? 0),
    modifiedTime: row.server_modified ?? row.client_modified ?? null,
    parentId: null,
    path: row.path_lower ?? row.path_display ?? '',
    revision: row.rev ?? null,
    isFolder: row['.tag'] === 'folder',
  };
}

function graphItem(row) {
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    mimeType: row.file?.mimeType ?? 'application/vnd.moments.folder',
    size: Number(row.size ?? 0),
    modifiedTime: row.fileSystemInfo?.lastModifiedDateTime ?? row.lastModifiedDateTime ?? null,
    parentId: row.parentReference?.id ?? null,
    isFolder: Boolean(row.folder),
  };
}

function graphNextLink(value) {
  if (!value) return null;
  const url = new URL(value);
  if (url.origin !== new URL(GRAPH).origin || !url.pathname.startsWith('/v1.0/')) throw new Error('OneDrive returned an invalid pagination URL');
  return url.toString();
}

export function createCloudProviderAdapter(provider, fetchImpl = fetch) {
  if (!['google', 'dropbox', 'onedrive'].includes(provider)) throw new Error('Unsupported cloud provider');

  async function listPage(accessToken, { path = '', cursor = null } = {}) {
    if (provider === 'google') {
      const url = new URL(`${DRIVE}/files`);
      url.searchParams.set('pageSize', '1000');
      url.searchParams.set('orderBy', 'name');
      url.searchParams.set('fields', 'nextPageToken,files(id,name,mimeType,size,modifiedTime,parents)');
      const parentQuery = path ? `'${path.replaceAll("'", "\\'")}' in parents and trashed = false` : "'root' in parents and trashed = false";
      url.searchParams.set('q', parentQuery);
      if (cursor) url.searchParams.set('pageToken', cursor);
      const response = await expectOk(provider, await fetchImpl(url, { headers: bearer(accessToken) }));
      const result = await response.json();
      return { items: (result.files ?? []).map(driveItem), nextCursor: result.nextPageToken ?? null };
    }
    if (provider === 'dropbox') {
      const continuation = Boolean(cursor);
      const url = `${DROPBOX_RPC}/files/list_folder${continuation ? '/continue' : ''}`;
      const payload = continuation ? { cursor } : { path, recursive: false, limit: 200, include_deleted: false };
      const response = await expectOk(provider, await fetchImpl(url, {
        method: 'POST',
        headers: bearer(accessToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      }));
      const result = await response.json();
      return { items: (result.entries ?? []).map(dropboxItem), nextCursor: result.has_more ? result.cursor : null };
    }
    let url = cursor ? graphNextLink(cursor) : path
      ? `${GRAPH}/me/drive/items/${encodeURIComponent(path)}/children?$top=200&$select=id,name,size,file,folder,parentReference,lastModifiedDateTime,fileSystemInfo`
      : `${GRAPH}/me/drive/root/children?$top=200&$select=id,name,size,file,folder,parentReference,lastModifiedDateTime,fileSystemInfo`;
    const response = await expectOk(provider, await fetchImpl(url, { headers: bearer(accessToken) }));
    const result = await response.json();
    return { items: (result.value ?? []).map(graphItem), nextCursor: graphNextLink(result['@odata.nextLink']) };
  }

  async function stat(accessToken, remoteId) {
    if (provider === 'google') {
      const url = new URL(`${DRIVE}/files/${encodeURIComponent(remoteId)}`);
      url.searchParams.set('fields', 'id,name,mimeType,size,modifiedTime,parents');
      return driveItem(await (await expectOk(provider, await fetchImpl(url, { headers: bearer(accessToken) }))).json());
    }
    if (provider === 'dropbox') {
      const response = await expectOk(provider, await fetchImpl(`${DROPBOX_RPC}/files/get_metadata`, {
        method: 'POST', headers: bearer(accessToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ path: remoteId }),
      }));
      return dropboxItem(await response.json());
    }
    const response = await expectOk(provider, await fetchImpl(`${GRAPH}/me/drive/items/${encodeURIComponent(remoteId)}?$select=id,name,size,file,folder,parentReference,lastModifiedDateTime,fileSystemInfo`, { headers: bearer(accessToken) }));
    return graphItem(await response.json());
  }

  async function download(accessToken, remote, options = {}) {
    const item = typeof remote === 'string' ? { id: remote } : remote;
    let url;
    let init = { headers: bearer(accessToken) };
    if (provider === 'google') {
      const exported = googleExportForMime(item.mimeType);
      if (exported) {
        url = new URL(`${DRIVE}/files/${encodeURIComponent(item.id)}/export`);
        url.searchParams.set('mimeType', exported.mimeType);
      } else {
        url = new URL(`${DRIVE}/files/${encodeURIComponent(item.id)}`);
        url.searchParams.set('alt', 'media');
      }
    } else if (provider === 'dropbox') {
      url = `${DROPBOX_CONTENT}/files/download`;
      init = { method: 'POST', headers: bearer(accessToken, { 'Dropbox-API-Arg': JSON.stringify({ path: item.id }) }) };
    } else {
      url = `${GRAPH}/me/drive/items/${encodeURIComponent(item.id)}/content`;
    }
    const response = await expectOk(provider, await fetchImpl(url, init));
    return { response, exportInfo: provider === 'google' ? googleExportForMime(item.mimeType) : null, maxBytes: provider === 'google' && googleExportForMime(item.mimeType) ? 10 * 1024 * 1024 : null, ...options };
  }

  async function quota(accessToken) {
    let url;
    let init = { headers: bearer(accessToken) };
    if (provider === 'google') {
      url = `${DRIVE}/about?fields=storageQuota`;
    } else if (provider === 'dropbox') {
      url = `${DROPBOX_RPC}/users/get_space_usage`;
      init = { method: 'POST', headers: bearer(accessToken, { 'Content-Type': 'application/json' }), body: 'null' };
    } else {
      url = `${GRAPH}/me/drive?$select=quota`;
    }
    const result = await (await expectOk(provider, await fetchImpl(url, init))).json();
    const value = provider === 'google' ? result.storageQuota : provider === 'dropbox' ? result : result.quota;
    const used = Number(value?.usage ?? value?.used ?? 0);
    const totalValue = provider === 'dropbox' ? value?.allocation?.allocated : value?.limit;
    const total = totalValue == null ? null : Number(totalValue);
    const remaining = value?.remaining;
    return { used, total, available: remaining == null ? (total == null ? null : Math.max(0, total - used)) : Number(remaining) };
  }

  async function createFolder(accessToken, { name, parentId } = {}) {
    if (!name || name.length > 255) throw new Error('Invalid destination folder name');
    if (provider === 'google') {
      const response = await expectOk(provider, await fetchImpl(DRIVE + '/files?fields=id,name,mimeType,parents', {
        method: 'POST',
        headers: bearer(accessToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parentId ? { parents: [parentId] } : {}) }),
      }));
      return driveItem(await response.json());
    }
    if (provider === 'dropbox') {
      const path = (parentId || '') + '/' + name;
      const response = await expectOk(provider, await fetchImpl(DROPBOX_RPC + '/files/create_folder_v2', {
        method: 'POST', headers: bearer(accessToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ path, autorename: true }),
      }));
      return dropboxItem((await response.json()).metadata);
    }
    const url = parentId
      ? GRAPH + '/me/drive/items/' + encodeURIComponent(parentId) + '/children'
      : GRAPH + '/me/drive/root/children';
    const response = await expectOk(provider, await fetchImpl(url, {
      method: 'POST', headers: bearer(accessToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'rename' }),
    }));
    return graphItem(await response.json());
  }
  async function createUploadSession(accessToken, { name, size, parentId, remoteId, mimeType = 'application/octet-stream', conflict = 'rename' }) {
    if (provider === 'google') {
      const metadata = { name };
      if (parentId) metadata.parents = [parentId];
      const url = new URL(remoteId ? `${DRIVE_UPLOAD}/files/${encodeURIComponent(remoteId)}` : `${DRIVE_UPLOAD}/files`);
      url.searchParams.set('uploadType', 'resumable');
      url.searchParams.set('fields', 'id,name,size,mimeType,modifiedTime');
      const response = await expectOk(provider, await fetchImpl(url, {
        method: remoteId ? 'PATCH' : 'POST',
        headers: bearer(accessToken, { 'Content-Type': 'application/json', 'X-Upload-Content-Type': mimeType, 'X-Upload-Content-Length': String(size) }),
        body: JSON.stringify(metadata),
      }));
      const uploadUrl = response.headers.get('location');
      if (!uploadUrl) throw new Error('Google Drive did not return a resumable upload URL');
      return { uploadUrl, offset: 0, provider };
    }
    if (provider === 'dropbox') {
      const url = `${DROPBOX_CONTENT}/files/upload_session/start`;
      const response = await expectOk(provider, await fetchImpl(url, {
        method: 'POST',
        headers: bearer(accessToken, { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': JSON.stringify({ close: false }) }),
        body: new Uint8Array(),
      }));
      const result = await response.json();
      return { sessionId: result.session_id, offset: 0, provider, remoteId, name, mimeType, conflict };
    }
    const path = remoteId
      ? `${GRAPH}/me/drive/items/${encodeURIComponent(remoteId)}/createUploadSession`
      : parentId
        ? `${GRAPH}/me/drive/items/${encodeURIComponent(parentId)}:/${encodeURIComponent(name)}:/createUploadSession`
        : `${GRAPH}/me/drive/root:/${encodeURIComponent(name)}:/createUploadSession`;
    const response = await expectOk(provider, await fetchImpl(path, {
      method: 'POST',
      headers: bearer(accessToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ item: { name, '@microsoft.graph.conflictBehavior': remoteId || conflict === 'overwrite' ? 'replace' : conflict === 'skip' ? 'fail' : 'rename' } }),
    }));
    const result = await response.json();
    return { uploadUrl: result.uploadUrl, offset: 0, provider };
  }

  async function uploadChunk(accessToken, session, bytes, { offset, total, name, parentId, final = false } = {}) {
    if (session.provider !== provider) throw new Error('Upload session belongs to a different provider');
    if (provider === 'dropbox') {
      const finish = final || offset + bytes.byteLength >= total;
      if (!session.sessionId) throw new Error('Dropbox upload session is missing');
      const url = finish ? `${DROPBOX_CONTENT}/files/upload_session/finish` : `${DROPBOX_CONTENT}/files/upload_session/append_v2`;
      const arg = finish
        ? {
          cursor: { session_id: session.sessionId, offset },
          commit: {
            path: `${parentId || ''}/${name}`,
            mode: session.remoteId
              ? { '.tag': 'update', update: session.remoteId }
              : session.conflict === 'overwrite' ? 'overwrite' : 'add',
            autorename: session.conflict === 'rename', mute: true,
          },
        }
        : { cursor: { session_id: session.sessionId, offset }, close: false };
      const response = await expectOk(provider, await fetchImpl(url, {
        method: 'POST', headers: bearer(accessToken, { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': JSON.stringify(arg) }), body: bytes,
      }));
      return { done: finish, offset: offset + bytes.byteLength, result: finish ? await response.json() : null };
    }
    const end = offset + bytes.byteLength - 1;
    const response = await expectOk(provider, await fetchImpl(session.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Length': String(bytes.byteLength), 'Content-Range': `bytes ${offset}-${end}/${total}`, ...(provider === 'google' ? { 'Content-Type': 'application/octet-stream' } : {}) },
      body: bytes,
    }));
    if (response.status === 308) return { done: false, offset: end + 1, next: response.headers.get('range') };
    let result = null;
    try { result = await response.json(); } catch {}
    return { done: true, offset: end + 1, result };
  }

  async function refreshToken({ refreshToken, clientId, clientSecret }) {
    const url = provider === 'google' ? 'https://oauth2.googleapis.com/token'
      : provider === 'dropbox' ? 'https://api.dropbox.com/oauth2/token'
        : 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
    const form = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId });
    if (clientSecret) form.set('client_secret', clientSecret);
    const response = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new ProviderHttpError(provider, response, payload);
      error.code = payload.error;
      throw error;
    }
    return payload;
  }

  return { listPage, stat, download, quota, createFolder, createUploadSession, uploadChunk, refreshToken };
}
