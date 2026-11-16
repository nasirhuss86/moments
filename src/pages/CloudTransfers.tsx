import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, ChevronRight, Download, File, FileArchive, Folder, HardDrive, LockKeyhole, RefreshCw, ShieldCheck, Upload, X } from '../components/ui/icons';
import type { Album, LibraryFile, Photo } from '../types';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/layout/PageHeader';
import { get, post, del } from '../services/api';
import { createCloudProviderAdapter, matchesCloudFileType, type CloudItem } from '../../worker/src/cloud/providers.mjs';
import { extractArchiveParts } from '../services/takeout-import';
import { loadVariant } from '../services/media';
import { loadSecureDocuments, type SecureDocument } from '../services/secureDocuments';
import { useSecureVault } from '../services/secureVault';
import { useUploads } from '../stores/uploads';
import { useLibrary } from '../stores/library';
import { useUi } from '../stores/ui';
import { keystore, b64u, randomBytes } from '../services/vault';
import { createApiKeyVaultEnvelope } from '../services/developer';
import { duplicateSignature } from '../../worker/src/cloud/transfer-policy.mjs';
import { cn, formatBytes } from '../utils/format';
import { Select, type SelectOption } from '../components/ui/Select';
import { PROVIDER_LOGOS } from '../components/ui/BrandLogos';
import type { AppIcon } from '../components/ui/icons';

type FileType = 'all' | 'photos' | 'videos' | 'documents';
const FILE_TYPES: SelectOption<FileType>[] = [
  { value: 'all', label: 'All files' }, { value: 'photos', label: 'Photos' }, { value: 'videos', label: 'Videos' }, { value: 'documents', label: 'Documents' },
];
const CONFLICTS: SelectOption<'rename' | 'skip' | 'overwrite'>[] = [
  { value: 'rename', label: 'Rename copy' }, { value: 'skip', label: 'Skip' }, { value: 'overwrite', label: 'Overwrite' },
];
const EXPORT_MODES: SelectOption<'server' | 'browser'>[] = [
  { value: 'server', label: 'Background transfer' }, { value: 'browser', label: 'This browser' },
];

type Provider = 'google' | 'dropbox' | 'onedrive';
type Direction = 'import' | 'export';
type Connection = { id: string; provider: Provider; label: string; status: string; reauthReason: string | null; scopes: string[] };
type Transfer = { id: string; connectionId: string; provider: Provider | null; direction: Direction; status: string; totalFiles: number; doneFiles: number; failedFiles: number; totalBytes: number; doneBytes: number; error: string | null; createdAt: number };
type TransferFile = { id: string; status: string; size: number; doneBytes: number; error: string | null; metadata: CloudItem };
type SelectedCloud = CloudItem & { folderPath?: string };
type ExportItem = { id: string; name: string; size: number; mimeType: string; parts: Photo['parts']; access?: Photo['access']; albumName?: string; updatedAt?: string };
const labels: Record<Provider, string> = { google: 'Google Drive', dropbox: 'Dropbox', onedrive: 'OneDrive' };
const driveReadonly = 'https://www.googleapis.com/auth/drive.readonly';
async function transferKey() {
  const apiKey = 'mom_live_' + b64u(randomBytes(24));
  const vaultKeyEnc = await createApiKeyVaultEnvelope(keystore.vault(), apiKey);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(apiKey)));
  return { apiKey, vaultKeyEnc, keyPrefix: apiKey.slice(0, 14), keyHash: Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') };
}

function ArchiveImport() {
  const enqueue = useUploads((s) => s.enqueue);
  const toast = useUi((s) => s.toast);
  const takeout = useRef<HTMLInputElement>(null);
  const apple = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState('');
  const run = async (mode: 'takeout' | 'apple', input: HTMLInputElement | null) => {
    const zips = [...(input?.files ?? [])];
    if (!zips.length) return;
    setBusy(true);
    setProgress({ done: 0, total: zips.reduce((sum, file) => sum + file.size, 0) });
    try {
      const result = await extractArchiveParts(zips, mode, (done, total) => setProgress({ done, total }));
      if (!result.files.length) throw new Error('No supported media files were found in these ZIP archives.');
      for (let i = 0; i < result.files.length; i += 100) {
        const batch = result.files.slice(i, i + 100);
        enqueue(batch.map((entry) => entry.file), undefined, batch.map((entry) => entry.path), batch.map((entry) => entry.metadata));
      }
      setNote(result.note);
      toast(result.files.length + ' files added to your encrypted upload queue');
      if (input) input.value = '';
    } catch (e) { toast((e as Error).message); }
    finally { setBusy(false); setProgress(null); }
  };
  return <section className="mt-6 rounded-[22px] bg-surface p-4 shadow-[0_0_0_1px_var(--border)] sm:p-5">
    <div className="flex items-start gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-primary-soft text-primary"><FileArchive size={19} /></span><div><h2 className="text-[16px] font-bold text-fg">Import a photo archive</h2><p className="mt-1 text-[13px] text-muted">ZIPs are read in this browser; imported files are encrypted on your device and added to the regular library.</p></div></div>
    <input ref={takeout} type="file" accept=".zip,application/zip" multiple className="hidden" onChange={(e) => void run('takeout', e.currentTarget)} />
    <input ref={apple} type="file" accept=".zip,application/zip" multiple className="hidden" onChange={(e) => void run('apple', e.currentTarget)} />
    <div className="mt-4 flex flex-wrap gap-2"><Button variant="primary" icon={Upload} disabled={busy} onClick={() => takeout.current?.click()}>{busy ? 'Reading archive…' : 'Choose Google Takeout ZIPs'}</Button><Button disabled={busy} onClick={() => apple.current?.click()}>Choose Apple ZIPs</Button></div>
    {progress && <p className="mt-3 text-[12px] text-muted">Reading {formatBytes(progress.done)} / {formatBytes(progress.total)}</p>}
    {note && <p className="mt-3 text-[12px] text-muted">{note}</p>}
  </section>;
}

export default function CloudTransfers() {
  const toast = useUi((s) => s.toast);
  const photos = useLibrary((s) => s.photos);
  const files = useLibrary((s) => s.files);
  const albums = useLibrary((s) => s.albums);
  const secureUnlocked = useSecureVault((s) => s.unlocked);
  const [providers, setProviders] = useState<{ id: Provider; name: string; configured: boolean }[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [detail, setDetail] = useState<{ transfer: Transfer; files: TransferFile[] } | null>(null);
  const [connectionId, setConnectionId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [direction, setDirection] = useState<Direction>('import');
  const [scopeFull, setScopeFull] = useState(false);
  const [browserConnection, setBrowserConnection] = useState<Connection | null>(null);
  const [browserItems, setBrowserItems] = useState<CloudItem[]>([]);
  const [browserPath, setBrowserPath] = useState<{ id: string; name: string }[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selectedCloud, setSelectedCloud] = useState<Map<string, SelectedCloud>>(new Map());
  const [selectedLibrary, setSelectedLibrary] = useState<Set<string>>(new Set());
  const [secureDocs, setSecureDocs] = useState<SecureDocument[]>([]);
  const [showVaultDocs, setShowVaultDocs] = useState(false);
  const [fileFilter, setFileFilter] = useState('all');
  const [foldersToAlbums, setFoldersToAlbums] = useState(true);
  const [albumsToFolders, setAlbumsToFolders] = useState(true);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [keepDates, setKeepDates] = useState(true);
  const [conflictPolicy, setConflictPolicy] = useState<'skip' | 'rename' | 'overwrite'>('rename');
  const [exportMode, setExportMode] = useState<'server' | 'browser'>('server');
  const [dryRun, setDryRun] = useState<any>(null);
  const [browserProgress, setBrowserProgress] = useState<{ name: string; done: number; total: number; status: string }[]>([]);
  const [scanProgress, setScanProgress] = useState<{ folders: number; files: number; bytes: number } | null>(null);

  const connection = connections.find((c) => c.id === connectionId) || connections[0] || null;
  const exportItems = useMemo(() => {
    const albumNames = new Map<string, string>();
    albums.forEach((a: Album) => a.photoIds.forEach((id) => { if (!albumNames.has(id)) albumNames.set(id, a.title); }));
    const regular: ExportItem[] = [
      ...photos.map((p: Photo) => ({ id: p.id, name: p.fileName || p.title, size: p.bytes, mimeType: p.mimeType, parts: p.parts, access: p.access, albumName: albumNames.get(p.id), updatedAt: p.addedAt, sourceModifiedAt: p.sourceModifiedAt || p.addedAt })),
      ...files.map((f: LibraryFile) => ({ id: f.id, name: f.name, size: f.bytes, mimeType: f.mimeType, parts: f.parts, access: f.access, updatedAt: f.updatedAt, sourceModifiedAt: f.sourceModifiedAt || f.updatedAt })),
    ];
    const secure: ExportItem[] = showVaultDocs ? secureDocs.filter((d) => !d.row.deletedAt && d.row.status === 'ready').map((d) => ({
      id: d.row.id, name: d.meta.fileName, size: d.row.size, mimeType: d.meta.mimeType, parts: d.row.parts,
      access: { type: 'secure' as const }, updatedAt: new Date(d.row.updatedAt).toISOString(),
    })) : [];
    return [...regular, ...secure];
  }, [photos, files, albums, showVaultDocs, secureDocs]);
  const chosen = exportItems.filter((item) => selectedLibrary.has(item.id));
  const containsVault = chosen.some((item) => item.access?.type === 'secure');
  const browserOnlySelected = chosen.some((item) => item.access?.type !== 'own');

  const refresh = useCallback(async (quiet = false) => {
    try {
      const [p, c, t] = await Promise.all([
        get<{ providers: { id: Provider; name: string; configured: boolean }[] }>('/cloud/providers'),
        get<{ connections: Connection[] }>('/cloud/connections'),
        get<{ transfers: Transfer[] }>('/cloud/transfers'),
      ]);
      setProviders(p.providers); setConnections(c.connections); setTransfers(t.transfers);
      setConnectionId((id) => c.connections.some((x) => x.id === id) ? id : c.connections[0]?.id || '');
      setError('');
    } catch (e) { if (!quiet) setError((e as Error).message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(true), 3500);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const detailTransferId = detail?.transfer.id;
  useEffect(() => {
    if (!detailTransferId) return;
    let live = true;
    const load = () => void get<{ transfer: Transfer; files: TransferFile[] }>('/cloud/transfers/' + detailTransferId)
      .then((result) => { if (live) setDetail(result); }).catch(() => {});
    load();
    const timer = window.setInterval(load, 2500);
    return () => { live = false; window.clearInterval(timer); };
  }, [detailTransferId]);

  const connect = async (provider: Provider, entireDrive = false) => {
    setBusy('connect');
    try { const r = await post<{ authorizeUrl: string }>('/cloud/' + provider + '/connect', { entireDrive }); window.location.assign(r.authorizeUrl); }
    catch (e) { toast((e as Error).message); setBusy(''); }
  };

  const browse = async (c = connection, path = '', append = false) => {
    if (!c) return;
    setBrowserConnection(c); if (!append && !path) setBrowserPath([]); setBusy('browse');
    try {
      const url = '/cloud/connections/' + encodeURIComponent(c.id) + '/list?path=' + encodeURIComponent(path) + (append && cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
      const page = await get<{ items: CloudItem[]; nextCursor: string | null }>(url);
      setBrowserItems((old) => append ? [...old, ...page.items] : page.items);
      setCursor(page.nextCursor);
    } catch (e) { toast((e as Error).message); }
    finally { setBusy(''); }
  };

  const picker = async (c: Connection) => {
    setBusy('picker');
    try {
      const auth = await get<{ accessToken: string; picker?: { apiKey?: string; appId?: string } }>('/cloud/connections/' + c.id + '/browser-token');
      const w = window as any;
      await new Promise<void>((resolve, reject) => {
        if (w.gapi?.load) { w.gapi.load('picker', { callback: resolve, onerror: reject }); return; }
        const script = document.createElement('script'); script.src = 'https://apis.google.com/js/api.js';
        script.onload = () => w.gapi.load('picker', { callback: resolve, onerror: reject });
        script.onerror = () => reject(new Error('Google Drive picker could not be loaded.'));
        document.head.appendChild(script);
      });
      setBusy('');
      const p = new w.google.picker.PickerBuilder().addView(w.google.picker.ViewId.DOCS).addView(w.google.picker.ViewId.FOLDERS)
        .enableFeature(w.google.picker.Feature.MULTISELECT_ENABLED).setOAuthToken(auth.accessToken)
        .setDeveloperKey(auth.picker?.apiKey || '').setAppId(auth.picker?.appId || '')
        .setCallback(async (data: any) => {
          if (data.action !== w.google.picker.Action.PICKED) return;
          try {
            const rows: CloudItem[] = [];
            for (const doc of data.docs || []) rows.push((await get<{ item: CloudItem }>('/cloud/connections/' + c.id + '/stat/' + encodeURIComponent(doc.id))).item);
            setSelectedCloud((old) => new Map([...old, ...rows.map((row) => [row.id, row] as [string, CloudItem])]));
            setDryRun(null);
          } catch (e) { toast((e as Error).message); }
        }).build();
      p.setVisible(true);
    } catch (e) { toast((e as Error).message); setBusy(''); }
  };

  const toggleCloud = (item: CloudItem) => setSelectedCloud((old) => {
    const next = new Map(old);
    if (next.has(item.id)) next.delete(item.id);
    else next.set(item.id, { ...item, path: item.path || (connection?.provider === 'dropbox' ? item.id : undefined), folderPath: browserPath.map((part) => part.name).join('/') });
    return next;
  });

  const optionData = async (includeDuplicateHashes = true) => {
    const duplicateHashes: string[] = [];
    if (includeDuplicateHashes && direction === 'import' && skipDuplicates) {
      const existing = [
        ...photos.map((item) => ({ name: item.fileName || item.title, size: item.bytes, modifiedTime: item.sourceModifiedAt || item.addedAt })),
        ...files.map((item) => ({ name: item.name, size: item.bytes, modifiedTime: item.sourceModifiedAt || item.updatedAt })),
      ];
      if (existing.length > 20_000) throw new Error('This library has more than 20,000 items. Turn off duplicate skipping for this transfer.');
      for (let start = 0; start < existing.length; start += 250) {
        duplicateHashes.push(...await Promise.all(existing.slice(start, start + 250).map(duplicateSignature)));
      }
    }
    return { fileTypeFilter: fileFilter, foldersToAlbums, albumsToFolders, skipDuplicates, duplicateHashes, keepOriginalDates: keepDates, conflictPolicy, exportMode };
  };
  const makeSelection = () => direction === 'import'
    ? [...selectedCloud.values()].map((item) => ({ ...item, path: item.path || (connection?.provider === 'dropbox' ? item.id : undefined) }))
    : chosen.map((item) => ({ id: item.id, itemId: item.id, name: item.name, size: item.size, mimeType: item.mimeType, modifiedTime: item.updatedAt, albumName: item.albumName }));

  const review = async () => {
    if (!connection) return toast('Connect an account first.');
    if (direction === 'import' && !scopeFull && selectedCloud.size === 0) return toast('Choose files or folders first.');
    if (direction === 'export' && !chosen.length) return toast('Choose library items first.');
    setBusy('review');
    try {
      const scope = direction === 'import' && scopeFull ? 'full' : 'selected';
      const options = await optionData(false);
      const selection = makeSelection();
      let result = await post<any>('/cloud/transfers/dry-run', {
        connectionId: connection.id, direction, scope, selection, options,
      });
      const needsFolderScan = direction === 'import' && (scope === 'full' || [...selectedCloud.values()].some((item) => item.isFolder));
      if (needsFolderScan && !result.requiresFullDriveScope) {
        setScanProgress({ folders: 0, files: 0, bytes: 0 });
        const found = new Map<string, CloudItem & { folderPath?: string }>();
        const stack: { id: string; path: string; name: string; folderPath: string }[] = [];
        if (scope === 'full') stack.push({ id: '', path: '', name: '', folderPath: '' });
        else for (const item of selectedCloud.values()) if (item.isFolder) {
          stack.push({ id: item.id, path: item.path || item.id, name: item.name, folderPath: item.name });
        }
        const seenFolders = new Set<string>();
        let totalBytes = 0;
        while (stack.length) {
          const folder = stack.pop()!;
          const folderKey = folder.path || folder.id || 'root';
          if (seenFolders.has(folderKey)) continue;
          seenFolders.add(folderKey);
          if (seenFolders.size > 100_000) throw new Error('This drive has too many folders to estimate safely. Narrow the selection and try again.');
          let cursor: string | null = null;
          do {
            const listUrl: string = '/cloud/connections/' + encodeURIComponent(connection.id) + '/list?path=' + encodeURIComponent(folder.path) + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
            const cloudPage: { items: CloudItem[]; nextCursor: string | null } = await get(listUrl);
            for (const item of cloudPage.items) {
              if (item.isFolder) {
                stack.push({ id: item.id, path: item.path || item.id, name: item.name, folderPath: [folder.folderPath, item.name].filter(Boolean).join('/') });
              } else if (matchesCloudFileType(item, fileFilter) && !found.has(item.id)) {
                found.set(item.id, { ...item, folderPath: folder.folderPath || undefined });
                totalBytes += item.size;
              }
            }
            cursor = cloudPage.nextCursor;
            if (found.size > 100_000) throw new Error('This selection has more than 100,000 files. Narrow it and try again.');
            setScanProgress({ folders: seenFolders.size, files: found.size, bytes: totalBytes });
          } while (cursor);
        }
        if (scope !== 'full') for (const item of selectedCloud.values()) {
          if (!item.isFolder && matchesCloudFileType(item, fileFilter) && !found.has(item.id)) {
            found.set(item.id, item);
            totalBytes += item.size;
          }
        }
        result = { ...result, fileCount: found.size, totalBytes, estimatedSeconds: Math.ceil(totalBytes / (8 * 1024 * 1024)) };
      }
      setDryRun(result);
    } catch (e) { toast((e as Error).message); }
    finally { setBusy(''); setScanProgress(null); }
  };

  const startServer = async () => {
    if (!connection || !dryRun) return;
    if (browserOnlySelected) return toast('Shared and Secure Vault items can only be exported in this browser.');
    setBusy('start');
    try {
      await post('/cloud/transfers', { connectionId: connection.id, direction, scope: direction === 'import' && scopeFull ? 'full' : 'selected', selection: makeSelection(), options: await optionData(true), ...await transferKey() });
      setDryRun(null); await refresh(true); toast('Transfer added to the queue');
    } catch (e) { toast((e as Error).message); }
    finally { setBusy(''); }
  };

  const browserExport = async () => {
    if (!connection || !chosen.length) return toast('Choose library items first.');
    if (containsVault && !window.confirm('The selected Secure Vault documents will be decrypted in this browser and uploaded to ' + labels[connection.provider] + '. Continue?')) return;
    setBusy('browser-export');
    setBrowserProgress(chosen.map((x) => ({ name: x.name, done: 0, total: x.size, status: 'queued' })));
    try {
      const { accessToken } = await get<{ accessToken: string }>('/cloud/connections/' + connection.id + '/browser-token');
      const adapter = createCloudProviderAdapter(connection.provider);
      const folders = new Map<string, string>();
      const folderItems = new Map<string, CloudItem[]>();
      for (let i = 0; i < chosen.length; i++) {
        const item = chosen[i];
        try {
          let parentId = '';
          if (albumsToFolders && item.albumName) {
            if (!folders.has(item.albumName)) {
              const created = await adapter.createFolder(accessToken, { name: item.albumName });
              folders.set(item.albumName, connection.provider === 'dropbox' ? (created.path || created.id) : created.id);
            }
            parentId = folders.get(item.albumName)!;
          }
          const destinationKey = parentId;
          if (!folderItems.has(destinationKey)) {
            const rows: CloudItem[] = [];
            let cursor: string | null = null;
            do {
              const page = await adapter.listPage(accessToken, { path: parentId, cursor });
              rows.push(...page.items.filter((row) => !row.isFolder));
              cursor = page.nextCursor;
            } while (cursor);
            folderItems.set(destinationKey, rows);
          }
          const existing = folderItems.get(destinationKey)!.find((row) => row.name.toLowerCase() === item.name.toLowerCase());
          if (existing && conflictPolicy === 'skip') {
            setBrowserProgress((rows) => rows.map((row, n) => n === i ? { ...row, done: row.total, status: 'skipped' } : row));
            continue;
          }
          let name = item.name;
          if (existing && conflictPolicy === 'rename') {
            const dot = name.lastIndexOf('.');
            const stem = dot > 0 ? name.slice(0, dot) : name;
            const extension = dot > 0 ? name.slice(dot) : '';
            let copy = 2;
            do { name = stem + ' (' + copy++ + ')' + extension; }
            while (folderItems.get(destinationKey)!.some((row) => row.name.toLowerCase() === name.toLowerCase()));
          }
          setBrowserProgress((rows) => rows.map((row, n) => n === i ? { ...row, status: 'downloading' } : row));
          const blob = await loadVariant({
            id: item.id, access: item.access || { type: 'own' }, parts: item.parts, mimeType: item.mimeType, bytes: item.size,
          } as any, 'orig', (fraction) => setBrowserProgress((rows) => rows.map((row, n) => n === i
            ? { ...row, done: Math.floor(item.size * fraction), status: 'downloading' } : row)));
          const remoteId = existing && conflictPolicy === 'overwrite'
            ? (connection.provider === 'dropbox' ? (existing.revision || undefined) : existing.id) : undefined;
          const session = await adapter.createUploadSession(accessToken, {
            name, size: blob.size, parentId, remoteId, mimeType: item.mimeType, conflict: conflictPolicy,
          });
          let offset = 0;
          while (offset < blob.size) {
            const end = Math.min(blob.size, offset + 10 * 1024 * 1024);
            const chunk = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
            const result = await adapter.uploadChunk(accessToken, session, chunk, { offset, total: blob.size, name, parentId, final: end === blob.size });
            offset = Number(result.offset) || end;
            setBrowserProgress((rows) => rows.map((row, n) => n === i ? { ...row, done: offset, total: blob.size, status: 'uploading' } : row));
          }
          if (!existing || conflictPolicy === 'rename') folderItems.get(destinationKey)!.push({ id: name, name, size: blob.size, mimeType: item.mimeType, modifiedTime: null, parentId: parentId || null, isFolder: false });
          setBrowserProgress((rows) => rows.map((row, n) => n === i ? { ...row, done: item.size, status: 'complete' } : row));
        } catch (e) {
          setBrowserProgress((rows) => rows.map((row, n) => n === i ? { ...row, status: 'failed' } : row));
          toast(item.name + ': ' + (e as Error).message);
        }
      }
    } catch (e) { toast((e as Error).message); }
    finally { setBusy(''); }
  };

  const toggleVaultDocs = async () => {
    if (!secureUnlocked) return toast('Unlock Secure Vault first.');
    if (!showVaultDocs) {
      setBusy('vault');
      try { setSecureDocs(await loadSecureDocuments()); setShowVaultDocs(true); }
      catch (e) { toast((e as Error).message); }
      finally { setBusy(''); }
    } else {
      setShowVaultDocs(false);
      setSelectedLibrary((old) => { const next = new Set(old); secureDocs.forEach((d) => next.delete(d.row.id)); return next; });
    }
  };

  const action = async (t: Transfer, name: 'pause' | 'resume' | 'cancel' | 'retry' | 'delete') => {
    setBusy(name + t.id);
    try {
      if (name === 'delete') await del('/cloud/transfers/' + t.id);
      else if (name === 'retry') await post('/cloud/transfers/' + t.id + '/retry', await transferKey());
      else await post('/cloud/transfers/' + t.id + '/' + name);
      await refresh(true);
      if (name === 'delete' && detail?.transfer.id === t.id) setDetail(null);
    } catch (e) { toast((e as Error).message); }
    finally { setBusy(''); }
  };

  const percent = (t: Transfer) => t.totalBytes ? Math.min(100, Math.round(t.doneBytes * 100 / t.totalBytes)) : t.totalFiles ? Math.round(t.doneFiles * 100 / t.totalFiles) : 0;
  const visibleBrowser = browserItems.filter((x) => x.isFolder || matchesCloudFileType(x, fileFilter));
  const connectionOptions: SelectOption<string>[] = connections.length
    ? connections.map((c) => ({ value: c.id, label: c.label || labels[c.provider], detail: labels[c.provider], icon: PROVIDER_LOGOS[c.provider] as unknown as AppIcon }))
    : [{ value: '', label: 'Connect an account above' }];
  return <div className="mx-auto max-w-5xl pb-10">
    <PageHeader className="pt-4 lg:pt-3" title="Connected storage" subtitle="Move files between Moments and your cloud accounts, or import a photo archive." actions={<Button size="sm" icon={RefreshCw} onClick={() => void refresh()} disabled={loading}>Refresh</Button>} />
    {error && <p role="alert" className="mt-4 rounded-2xl bg-danger/10 px-4 py-3 text-[13px] text-danger">{error}</p>}

    <section className="mt-5 rounded-[22px] bg-surface p-4 shadow-[0_0_0_1px_var(--border)] sm:p-5">
      <div className="flex items-start justify-between gap-3"><div><h2 className="text-[16px] font-bold text-fg">Cloud accounts</h2><p className="mt-1 text-[13px] text-muted">Your sign-in stays protected and can be disconnected any time.</p></div><HardDrive size={21} className="text-primary" /></div>
      {!providers.length ? <p className="mt-4 rounded-2xl bg-surface-2 p-4 text-[13px] text-muted">Loading cloud services…</p> :
        <div className="mt-4 grid gap-3 md:grid-cols-3">{providers.map((p) => {
          const c = connections.find((x) => x.provider === p.id);
          const Logo = PROVIDER_LOGOS[p.id];
          return <article key={p.id} className={cn('liquid-glass flex flex-col rounded-[20px] p-4', !p.configured && !c && 'opacity-80')}>
            <div className="flex items-center gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-white shadow-[0_1px_3px_rgb(0_0_0/0.12),inset_0_0_0_1px_rgb(0_0_0/0.05)]"><Logo size={24} /></span>
              <div className="min-w-0 flex-1"><p className="truncate text-[14.5px] font-semibold text-fg">{p.name}</p><p className="truncate text-[12px] text-muted">{c?.label || (p.configured ? 'Not connected' : 'Not set up on this server yet')}</p></div>
              {c?.status === 'connected' && <CheckCircle2 size={18} className="shrink-0 text-emerald-500" aria-label="Connected" />}
            </div>
            {c?.status === 'reauth_required' && <p className="mt-3 rounded-xl bg-amber-500/10 p-2.5 text-[12px] text-amber-700 dark:text-amber-300">Reconnect to continue{c.reauthReason ? ': ' + c.reauthReason : '.'}</p>}
            <div className="mt-auto flex flex-wrap gap-2 pt-3">
              {!c || c.status !== 'connected' ? <Button size="sm" variant="primary" disabled={!!busy || !p.configured} onClick={() => void connect(p.id)}>{!p.configured ? 'Coming soon' : c ? 'Reconnect' : 'Connect'}</Button> :
                <><Button size="sm" onClick={() => { setDirection('import'); setScopeFull(false); if (p.id === 'google') void picker(c); else void browse(c); }}>Choose files</Button><Button size="sm" onClick={() => {
                  if (!window.confirm('Disconnect ' + p.name + '?')) return;
                  void del('/cloud/connections/' + c.id).then(() => refresh(true), (e) => toast((e as Error).message));
                }}>Disconnect</Button></>}
              {p.id === 'google' && c?.status === 'connected' && !c.scopes.includes(driveReadonly) && <Button size="sm" onClick={() => void connect('google', true)} disabled={!!busy}>Enable entire Drive</Button>}
            </div>
          </article>;
        })}</div>}
    </section>

    <p className="mt-3 rounded-2xl bg-surface-2 px-4 py-3 text-[12px] leading-relaxed text-muted">Background imports briefly let the transfer service read each source file so it can encrypt it for your Moments library. Imported files go to your regular library, not Secure Vault.</p>

    <section className="mt-5 rounded-[22px] bg-surface p-4 shadow-[0_0_0_1px_var(--border)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-[16px] font-bold text-fg">Start a transfer</h2><p className="mt-1 text-[13px] text-muted">Imports go to your regular library. The service can read imported files while the transfer runs.</p></div>
        <div className="flex rounded-full bg-surface-2 p-1">{(['import', 'export'] as Direction[]).map((x) => <button key={x} type="button" onClick={() => { setDirection(x); setDryRun(null); }} className={cn('rounded-full px-3.5 py-2 text-[12px] font-semibold capitalize', direction === x ? 'bg-primary text-white' : 'text-muted')}>{x}</button>)}</div>
      </div>
      <div className="mt-4">
        <p className="mb-1.5 text-[12.5px] font-semibold text-muted">Connected account</p>
        <Select
          label="Connected account"
          value={connection?.id || ''}
          options={connectionOptions}
          onChange={(value) => { if (!value) return; setConnectionId(value); setSelectedCloud(new Map()); setBrowserPath([]); }}
        />
      </div>

      {direction === 'import' ? <>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {connection?.provider === 'google' ? <Button size="sm" onClick={() => void picker(connection)} disabled={!!busy}>Browse Google Drive</Button> : <Button size="sm" onClick={() => void browse()} disabled={!connection || !!busy}>Browse files</Button>}
          <Button size="sm" onClick={() => { setScopeFull(!scopeFull); setSelectedCloud(new Map()); setDryRun(null); }} disabled={!connection}>{scopeFull ? 'Use selected files' : 'Import entire drive'}</Button>
          <div className="ml-auto flex items-center gap-2 text-[12px] text-muted">Type<Select label="File type" compact className="w-[150px]" value={fileFilter as FileType} options={FILE_TYPES} onChange={setFileFilter} /></div>
        </div>
        {scopeFull && <p className="mt-3 rounded-xl bg-amber-500/10 p-3 text-[12px] leading-relaxed text-amber-800 dark:text-amber-200">The full drive will be scanned. Google requires additional restricted access; unverified Google apps may be limited to configured test users.</p>}
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-[12px] text-muted"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={foldersToAlbums} onChange={(e) => setFoldersToAlbums(e.target.checked)} />Create albums from folders</label>
          <label className="flex items-center gap-2 text-[12px] text-muted"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={keepDates} onChange={(e) => setKeepDates(e.target.checked)} />Keep original dates</label>
          <label className="flex items-center gap-2 text-[12px] text-muted"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={skipDuplicates} onChange={(e) => setSkipDuplicates(e.target.checked)} />Skip duplicate source files</label>
        </div>
        {selectedCloud.size > 0 && <p className="mt-3 text-[12px] text-muted">{selectedCloud.size} selected · selected folders are scanned recursively.</p>}
      </> : <>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setSelectedLibrary(new Set(exportItems.map((x) => x.id)))}>Select all</Button>
          <Button size="sm" onClick={() => setSelectedLibrary(new Set())}>Clear selection</Button>
          <Button size="sm" onClick={() => void toggleVaultDocs()} disabled={!secureUnlocked || !!busy}>{showVaultDocs ? 'Hide Secure Vault documents' : secureUnlocked ? 'Include Secure Vault documents' : 'Unlock Secure Vault to include documents'}</Button>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-[12px] text-muted"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={albumsToFolders} onChange={(e) => setAlbumsToFolders(e.target.checked)} />Create folders from albums</label>
          <div className="flex items-center gap-2 text-[12px] text-muted">If a file exists<Select label="If a file exists" compact className="w-[160px]" value={conflictPolicy} options={CONFLICTS} onChange={(v) => setConflictPolicy(v)} /></div>
          <div className="flex items-center gap-2 text-[12px] text-muted">Export using<Select label="Export using" compact className="w-[190px]" value={exportMode} options={EXPORT_MODES} onChange={(v) => setExportMode(v)} /></div>
        </div>
        {exportMode === 'browser' && <p className="mt-3 rounded-xl bg-primary-soft p-3 text-[12px] text-primary-soft-fg">Keep this tab open. Files are decrypted here before upload.</p>}
        {containsVault && <p className="mt-3 rounded-xl bg-amber-500/10 p-3 text-[12px] text-amber-800 dark:text-amber-200"><LockKeyhole size={15} className="mr-1 inline" />Secure Vault files need browser export and extra confirmation.</p>}
        <div className="mt-3 max-h-64 overflow-y-auto rounded-2xl bg-surface-2 p-2">{exportItems.map((x) => <label key={x.id} className="flex min-w-0 items-center gap-2 rounded-xl px-2 py-2">
          <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={selectedLibrary.has(x.id)} onChange={() => setSelectedLibrary((old) => { const next = new Set(old); if (next.has(x.id)) next.delete(x.id); else next.add(x.id); return next; })} />
          {x.access?.type === 'secure' ? <LockKeyhole size={15} className="text-primary" /> : <File size={15} className="text-primary" />}
          <span className="min-w-0 flex-1 truncate text-[13px] text-fg">{x.name}</span><span className="text-[11px] text-muted">{formatBytes(x.size)}</span>
        </label>)}</div>
        <p className="mt-2 text-[12px] text-muted">{chosen.length} selected of {exportItems.length} library items</p>
      </>}

      <div className="mt-4 flex flex-wrap gap-2"><Button variant="primary" icon={Check} disabled={!connection || !!busy} onClick={() => void review()}>{busy === 'review' ? 'Preparing review…' : 'Review transfer'}</Button>
        {direction === 'export' && exportMode === 'browser' && <Button icon={Upload} disabled={!connection || !!busy} onClick={() => void browserExport()}>Export in this browser</Button>}</div>
      {scanProgress && <p className="mt-3 text-[12px] text-muted">Scanning {scanProgress.folders} folders · {scanProgress.files} files · {formatBytes(scanProgress.bytes)}</p>}
      {dryRun && <div className="mt-4 rounded-[18px] bg-surface-2 p-4"><div className="flex gap-3"><ShieldCheck size={18} className="text-primary" /><div><p className="text-[14px] font-semibold text-fg">Ready to transfer</p><p className="mt-1 text-[12px] text-muted">{dryRun.fileCount == null ? 'The runner will count files during the scan.' : dryRun.fileCount + ' files'}{dryRun.totalBytes == null ? '' : ' · ' + formatBytes(dryRun.totalBytes)}</p>
        {direction === 'export' && dryRun.providerQuota?.available != null && <p className="mt-1 text-[12px] text-muted">Available at destination: {formatBytes(dryRun.providerQuota.available)}</p>}
        {dryRun.requiresFullDriveScope && <p className="mt-1 text-[12px] text-amber-700">Reconnect Google Drive with entire-drive access first.</p>}</div></div>
        <Button className="mt-3" variant="primary" disabled={!!busy || !dryRun.fitsQuota || dryRun.requiresFullDriveScope} onClick={() => exportMode === 'browser' && direction === 'export' ? void browserExport() : void startServer()}>{busy === 'start' ? 'Starting…' : 'Start transfer'}</Button>
      </div>}
      {browserProgress.length > 0 && <div className="mt-4 space-y-2 rounded-xl bg-surface-2 p-3">{browserProgress.map((x, i) => <div key={i}><div className="flex gap-2 text-[11px]"><span className="min-w-0 flex-1 truncate">{x.name}</span><span>{x.status}</span><span>{formatBytes(x.done)} / {formatBytes(x.total)}</span></div><div className="mt-1 h-1 overflow-hidden rounded-full bg-primary-soft"><div className="h-full bg-primary" style={{ width: (x.total ? x.done * 100 / x.total : 0) + '%' }} /></div></div>)}</div>}
    </section>

    <ArchiveImport />

    {browserConnection && <section className="mt-5 rounded-[22px] bg-surface p-4 shadow-[0_0_0_1px_var(--border)] sm:p-5">
      <div className="flex items-center justify-between gap-2"><div><h2 className="text-[15px] font-bold text-fg">Choose files to import</h2><p className="text-[12px] text-muted">{labels[browserConnection.provider]} · {browserPath.map((x) => x.name).join(' / ') || 'Home'}</p></div><Button size="sm" icon={X} onClick={() => setBrowserConnection(null)}>Close</Button></div>
      <div className="mt-3 flex flex-wrap items-center gap-1 text-[12px]"><button className="text-primary" onClick={() => { setBrowserPath([]); void browse(browserConnection, ''); }}>Home</button>{browserPath.map((x, i) => <span key={x.id} className="flex items-center gap-1"><ChevronRight size={12} /><button className="max-w-32 truncate text-primary" onClick={() => { const p = browserPath.slice(0, i + 1); setBrowserPath(p); void browse(browserConnection, p[p.length - 1].id); }}>{x.name}</button></span>)}</div>
      <p className="mt-2 text-[11px] text-muted">Select a file, or open a folder and select it to import recursively.</p>
      <div className="mt-3 max-h-72 overflow-y-auto rounded-2xl bg-surface-2 p-1">{visibleBrowser.map((x) => <div key={x.id} className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-2 hover:bg-fg/[0.04]">
        <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={selectedCloud.has(x.id)} onChange={() => toggleCloud(x)} aria-label={'Select ' + x.name} />
        <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => { if (!x.isFolder) return; const id = browserConnection.provider === 'dropbox' ? (x.path || x.id) : x.id; setBrowserPath((p) => [...p, { id, name: x.name }]); void browse(browserConnection, id); }}>
          {x.isFolder ? <Folder size={15} className="text-primary" /> : <File size={15} className="text-primary" />}<span className="min-w-0 flex-1 truncate text-[12px]">{x.name}</span><span className="text-[10px] text-muted">{x.isFolder ? '' : formatBytes(x.size)}</span>
        </button></div>)}
        {!visibleBrowser.length && <p className="p-4 text-center text-[12px] text-muted">{busy === 'browse' ? 'Loading…' : browserItems.length ? 'No files match this type.' : 'No files here.'}</p>}</div>
      {cursor && <Button size="sm" className="mt-2" disabled={!!busy} onClick={() => void browse(browserConnection, browserPath.at(-1)?.id || '', true)}>Load more</Button>}
      <Button size="sm" variant="primary" className="mt-3" onClick={() => { setBrowserConnection(null); setDirection('import'); }}>Use selection ({selectedCloud.size})</Button>
    </section>}

    <section className="mt-7"><div className="flex items-end justify-between"><div><h2 className="text-[17px] font-bold text-fg">Recent transfers</h2><p className="mt-1 text-[12px] text-muted">Progress updates automatically.</p></div><span className="text-[12px] text-muted">{transfers.filter((t) => ['queued', 'running', 'paused'].includes(t.status)).length} active</span></div>
      {!transfers.length && <p className="mt-3 rounded-[18px] bg-surface p-5 text-center text-[13px] text-muted">Transfers will appear here once started.</p>}
      <div className="mt-3 space-y-3">{transfers.map((t) => <article key={t.id} className="rounded-[20px] bg-surface p-4 shadow-[0_0_0_1px_var(--border)]">
        <div className="flex flex-wrap items-center gap-2"><span className="flex size-9 items-center justify-center rounded-xl bg-primary-soft text-primary">{t.direction === 'import' ? <Download size={17} /> : <Upload size={17} />}</span><div className="min-w-0 flex-1"><p className="text-[13px] font-semibold">{t.direction === 'import' ? 'Import from ' : 'Export to '}{labels[t.provider || 'google']}</p><p className="text-[11px] text-muted">{t.doneFiles}/{t.totalFiles} files · {formatBytes(t.doneBytes)} / {formatBytes(t.totalBytes)}</p></div><span className="text-[12px] capitalize text-muted">{t.status}</span></div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-primary-soft"><div className="h-full bg-primary" style={{ width: percent(t) + '%' }} /></div>{t.error && <p className="mt-2 text-[12px] text-danger">{t.error}</p>}
        <div className="mt-3 flex flex-wrap gap-3 text-[12px] font-semibold"><button className="text-primary" onClick={() => { if (detail?.transfer.id === t.id) setDetail(null); else void get<{ transfer: Transfer; files: TransferFile[] }>('/cloud/transfers/' + t.id).then(setDetail, (e) => toast((e as Error).message)); }}>Show files</button>
          {['queued', 'running'].includes(t.status) && <button className="text-muted" onClick={() => void action(t, 'pause')}>Pause</button>}
          {t.status === 'paused' && <button className="text-primary" onClick={() => void action(t, 'resume')}>Resume</button>}
          {t.status === 'failed' && t.failedFiles > 0 && <button className="text-primary" onClick={() => void action(t, 'retry')}>Retry failed files</button>}
          {['queued', 'running', 'paused'].includes(t.status) ? <button className="text-danger" onClick={() => void action(t, 'cancel')}>Cancel</button> : <button className="text-muted" onClick={() => void action(t, 'delete')}>Delete history</button>}</div>
        {detail?.transfer.id === t.id && <div className="mt-3 max-h-56 space-y-1 overflow-y-auto rounded-xl bg-surface-2 p-2">{detail.files.map((f) => <div key={f.id} className="flex gap-2 text-[11px]"><span className="min-w-0 flex-1 truncate">{f.metadata.name}</span><span className="text-muted">{f.status} · {formatBytes(f.doneBytes)} / {formatBytes(f.size)}</span>{f.error && <AlertTriangle size={13} className="text-danger" />}</div>)}</div>}
      </article>)}</div>
    </section>
    <p className="mt-6 flex items-center justify-center gap-1.5 text-center text-[11px] text-subtle"><LockKeyhole size={13} /> Cloud sign-in is protected; imported files are encrypted for your library.</p>
  </div>;
}
