import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudProviderAdapter, googleExportForMime, matchesCloudFileType } from './providers.mjs';

test('file type filters recognize extensions when providers omit MIME types', () => {
  assert.equal(matchesCloudFileType({ name: 'camera.HEIC', mimeType: 'application/octet-stream' }, 'photos'), true);
  assert.equal(matchesCloudFileType({ name: 'clip.mkv', mimeType: 'application/octet-stream' }, 'videos'), true);
  assert.equal(matchesCloudFileType({ name: 'record.odt', mimeType: 'application/octet-stream' }, 'documents'), true);
  assert.equal(matchesCloudFileType({ name: 'track.mp3', mimeType: 'audio/mpeg' }, 'documents'), false);
});

test('Google Drive adapter maps files and carries its page token forward', async () => {
  const calls = [];
  const adapter = createCloudProviderAdapter('google', async (url, init) => {
    calls.push([new URL(url), init]);
    return Response.json({
      nextPageToken: 'page-2',
      files: [{ id: 'g1', name: 'photo.jpg', mimeType: 'image/jpeg', size: '23', modifiedTime: '2026-01-02T03:04:05Z', parents: ['folder'] }],
    });
  });
  const page = await adapter.listPage('access', { path: 'folder', cursor: 'page-1' });
  assert.equal(calls[0][0].origin, 'https://www.googleapis.com');
  assert.equal(calls[0][0].searchParams.get('pageToken'), 'page-1');
  assert.equal(calls[0][0].searchParams.get('q'), "'folder' in parents and trashed = false");
  assert.equal(calls[0][1].headers.Authorization, 'Bearer access');
  assert.deepEqual(page, {
    items: [{ id: 'g1', name: 'photo.jpg', mimeType: 'image/jpeg', size: 23, modifiedTime: '2026-01-02T03:04:05Z', parentId: 'folder', isFolder: false }],
    nextCursor: 'page-2',
  });
});

test('Dropbox adapter uses list_folder/continue cursors and normalizes entries', async () => {
  const calls = [];
  const adapter = createCloudProviderAdapter('dropbox', async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return Response.json({ cursor: 'next', has_more: true, entries: [{ '.tag': 'folder', id: 'id:folder', name: 'Camera', path_lower: '/camera', path_display: '/Camera' }] });
  });
  const page = await adapter.listPage('access', { cursor: 'cursor-1' });
  assert.match(calls[0][0], /files\/list_folder\/continue$/);
  assert.deepEqual(calls[0][1], { cursor: 'cursor-1' });
  assert.equal(page.items[0].id, 'id:folder');
  assert.equal(page.items[0].isFolder, true);
  assert.equal(page.nextCursor, 'next');
});

test('OneDrive adapter follows Graph nextLink pagination', async () => {
  let requested;
  const adapter = createCloudProviderAdapter('onedrive', async (url) => {
    requested = String(url);
    return Response.json({ '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/drive/root/children?$skiptoken=next', value: [{ id: 'm1', name: 'clip.mp4', size: 42, lastModifiedDateTime: '2026-02-03T00:00:00Z', file: { mimeType: 'video/mp4' } }] });
  });
  const page = await adapter.listPage('access', { cursor: 'https://graph.microsoft.com/v1.0/me/drive/root/children?$skiptoken=one' });
  assert.equal(requested, 'https://graph.microsoft.com/v1.0/me/drive/root/children?$skiptoken=one');
  assert.equal(page.items[0].mimeType, 'video/mp4');
  assert.equal(page.items[0].size, 42);
  assert.equal(page.nextCursor, 'https://graph.microsoft.com/v1.0/me/drive/root/children?$skiptoken=next');
});

test('Google Workspace documents map to standard export formats', () => {
  assert.deepEqual(googleExportForMime('application/vnd.google-apps.document'), { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extension: '.docx' });
  assert.deepEqual(googleExportForMime('application/vnd.google-apps.spreadsheet'), { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extension: '.xlsx' });
  assert.deepEqual(googleExportForMime('application/vnd.google-apps.presentation'), { mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', extension: '.pptx' });
  assert.equal(googleExportForMime('image/jpeg'), null);
});

test('Dropbox quota reads allocated capacity and used bytes', async () => {
  const adapter = createCloudProviderAdapter('dropbox', async () => Response.json({ used: 1200, allocation: { '.tag': 'individual', allocated: 5000 } }));
  assert.deepEqual(await adapter.quota('access'), { used: 1200, total: 5000, available: 3800 });
});

test('Dropbox destination folders preserve their provider path for nested uploads', async () => {
  let request;
  const adapter = createCloudProviderAdapter('dropbox', async (_url, init) => {
    request = JSON.parse(init.body);
    return Response.json({ metadata: { '.tag': 'folder', id: 'id:folder', name: 'Camera', path_lower: '/parent/camera', path_display: '/Parent/Camera' } });
  });
  const folder = await adapter.createFolder('access', { name: 'Camera', parentId: '/parent' });
  assert.deepEqual(request, { path: '/parent/Camera', autorename: true });
  assert.equal(folder.path, '/parent/camera');
});

test('Dropbox overwrite uploads use the matched revision instead of creating a new conflict copy', async () => {
  const calls = [];
  const adapter = createCloudProviderAdapter('dropbox', async (url, init) => {
    calls.push([url, init]);
    if (url.endsWith('/upload_session/start')) return Response.json({ session_id: 'session' });
    return Response.json({ name: 'photo.jpg' });
  });
  const session = await adapter.createUploadSession('access', { name: 'photo.jpg', size: 2, parentId: '/photos', remoteId: 'rev-1', conflict: 'overwrite' });
  await adapter.uploadChunk('access', session, new Uint8Array([1, 2]), { offset: 0, total: 2, name: 'photo.jpg', parentId: '/photos', final: true });
  assert.deepEqual(JSON.parse(calls[1][1].headers['Dropbox-API-Arg']), {
    cursor: { session_id: 'session', offset: 0 },
    commit: { path: '/photos/photo.jpg', mode: { '.tag': 'update', update: 'rev-1' }, autorename: false, mute: true },
  });
});

test('Google Drive parent IDs escape apostrophes once in list queries', async () => {
  let requested;
  const adapter = createCloudProviderAdapter('google', async (url) => { requested = new URL(url); return Response.json({ files: [] }); });
  await adapter.listPage('access', { path: "folder'one" });
  assert.equal(requested.searchParams.get('q'), "'folder\\'one' in parents and trashed = false");
});
test('Google Drive lists only root children when the picker browser opens at root', async () => {
  let requested;
  const adapter = createCloudProviderAdapter('google', async (url) => { requested = new URL(url); return Response.json({ files: [] }); });
  await adapter.listPage('access');
  assert.equal(requested.searchParams.get('q'), "'root' in parents and trashed = false");
});

test('provider stat returns Google Picker-selected file metadata', async () => {
  const adapter = createCloudProviderAdapter('google', async (url) => {
    assert.match(String(url), /files\/picked-id/);
    return Response.json({ id: 'picked-id', name: 'photo.jpg', mimeType: 'image/jpeg', size: '27', modifiedTime: '2026-10-01T00:00:00Z', parents: ['folder-id'] });
  });
  assert.deepEqual(await adapter.stat('access', 'picked-id'), {
    id: 'picked-id', name: 'photo.jpg', mimeType: 'image/jpeg', size: 27, modifiedTime: '2026-10-01T00:00:00Z', parentId: 'folder-id', isFolder: false,
  });
});
