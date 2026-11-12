import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Check, Clock, Download, FileText, History, Loader2, LockKeyhole, Plus, Search, Share2, ShieldCheck, Trash2, UploadCloud, X } from '../ui/icons';
import { Button } from '../ui/Button';
import { Field } from '../ui/Dialogs';
import { useUi } from '../../stores/ui';
import { registerSecureVaultClearer, useSecureVault } from '../../services/secureVault';
import { createSecureDocumentShare, loadSecureDocuments, listSecureDocumentShares, purgeSecureDocument, restoreSecureDocument, revokeSecureDocumentShare, secureDocumentFile, trashSecureDocument, updateSecureDocument, uploadSecureDocument, type SecureDocument, type SecureDocumentInput, type SecureDocumentMeta, type SecureDocumentType, type SecureShareRecord } from '../../services/secureDocuments';
import { randomToken } from '../../services/vault';
import { formatBytes } from '../../utils/format';
import { openSecretEnvelope } from '../../services/secrets';
import { loadSecretRecords } from '../../services/secretRepository';
import { copySecureValue } from '../../services/secureVault';

const DOC_TYPES: Array<[SecureDocumentType, string]> = [
  ['passport', 'Passport'], ['national_id', 'National ID'], ['driving_licence', 'Driving licence'], ['contract', 'Contract'],
  ['tax', 'Tax'], ['medical', 'Medical'], ['insurance', 'Insurance'], ['bank_statement', 'Bank statement'],
  ['certificate', 'Certificate'], ['receipt', 'Receipt'], ['warranty', 'Warranty'], ['other', 'Other'],
];

type Draft = {
  title: string; documentType: SecureDocumentType; issuer: string; documentNumber: string; issueDate: string;
  expiryDate: string; folder: string; tags: string; notes: string; linkedSecretIds: string[]; ocrText: string;
};

const blankDraft = (title = ''): Draft => ({ title, documentType: 'other', issuer: '', documentNumber: '', issueDate: '', expiryDate: '', folder: 'Secure documents', tags: '', notes: '', linkedSecretIds: [], ocrText: '' });
const asDraft = (meta: SecureDocumentMeta): Draft => ({ title: meta.title, documentType: meta.documentType, issuer: meta.issuer ?? '', documentNumber: meta.documentNumber ?? '', issueDate: meta.issueDate ?? '', expiryDate: meta.expiryDate ?? '', folder: meta.folder ?? 'Secure documents', tags: meta.tags.join(', '), notes: meta.notes ?? '', linkedSecretIds: meta.linkedSecretIds ?? [], ocrText: meta.ocrText ?? '' });
const asInput = (draft: Draft, groupId: string, version: number, current: boolean): SecureDocumentInput => ({
  title: draft.title.trim(), documentType: draft.documentType, issuer: draft.issuer.trim(), documentNumber: draft.documentNumber.trim(),
  issueDate: draft.issueDate, expiryDate: draft.expiryDate, folder: draft.folder.trim() || 'Secure documents',
  tags: draft.tags.split(',').map((tag) => tag.trim()).filter(Boolean).slice(0, 30), notes: draft.notes.slice(0, 10_000), linkedSecretIds: draft.linkedSecretIds, ocrText: draft.ocrText,
  groupId, version, current,
});

function expiryDays(date: string) {
  if (!date) return null;
  const due = Date.parse(`${date}T00:00:00`);
  if (!Number.isFinite(due)) return null;
  return Math.ceil((due - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
}

export function SecureDocuments() {
  const key = useSecureVault((state) => state.key);
  const setExpiringCount = useSecureVault((state) => state.setExpiringCount);
  const toast = useUi((state) => state.toast);
  const openFilePreview = useUi((state) => state.openFilePreview);
  const [documents, setDocuments] = useState<SecureDocument[]>([]);
  const [secretOptions, setSecretOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [shares, setShares] = useState<SecureShareRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [trashView, setTrashView] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [query, setQuery] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SecureDocument | null>(null);
  const [versionOf, setVersionOf] = useState<SecureDocument | null>(null);
  const [draft, setDraft] = useState<Draft>(blankDraft());
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [shareTarget, setShareTarget] = useState<SecureDocument | null>(null);
  const [shareHours, setShareHours] = useState(24);
  const [sharePassword, setSharePassword] = useState('');
  const [oneTime, setOneTime] = useState(false);
  const [watermark, setWatermark] = useState(true);
  const [allowDownload, setAllowDownload] = useState(false);
  const [shareUrl, setShareUrl] = useState('');
  const [shareBusy, setShareBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [recognizing, setRecognizing] = useState(false);
  const ocrWorker = useRef<{ terminate: () => Promise<unknown> } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const uploadController = useRef<AbortController | null>(null);
  const sensitiveGeneration = useRef(0);
  const ocrGeneration = useRef(0);

  const resetSensitiveState = useCallback(() => {
    sensitiveGeneration.current++;
    ocrGeneration.current++;
    uploadController.current?.abort();
    uploadController.current = null;
    if (ocrWorker.current) void ocrWorker.current.terminate();
    ocrWorker.current = null;
    setRecognizing(false); setSecretOptions([]);
    setDocuments([]); setShares([]); setFile(null); setFormOpen(false); setDraft(blankDraft()); setEditing(null); setVersionOf(null);
    setShareTarget(null); setSharePassword(''); setShareUrl(''); setQuery(''); setProgress(0); setExpiringCount(0);
  }, [setExpiringCount]);

  useEffect(() => registerSecureVaultClearer(resetSensitiveState), [resetSensitiveState]);

  useEffect(() => {
    if (!key) { resetSensitiveState(); setLoading(false); return; }
    let active = true;
    setLoading(true); setError('');
    void Promise.all([loadSecureDocuments(trashView), trashView ? Promise.resolve({ shares: [] as SecureShareRecord[] }) : listSecureDocumentShares()])
      .then(([loaded, linkRows]) => {
        if (!active) return;
        setDocuments(loaded); setShares(linkRows.shares);
        const nowRows = loaded.filter((doc) => doc.meta.current && !trashView);
        setExpiringCount(nowRows.filter((doc) => { const days = expiryDays(doc.meta.expiryDate ?? ''); return days !== null && days <= 30; }).length);
      })
      .catch(() => active && setError('Secure documents could not be loaded. Check your connection and try again.'))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [key, trashView, setExpiringCount, resetSensitiveState]);

  useEffect(() => {
    if (!key) { setSecretOptions([]); return; }
    let active = true;
    void loadSecretRecords().then((rows) => Promise.all(rows.map(async (row) => ({ id: row.id, name: (await openSecretEnvelope(row, key)).name }))))
      .then((options) => active && setSecretOptions(options))
      .catch(() => active && setSecretOptions([]));
    return () => { active = false; };
  }, [key]);

  const groups = useMemo(() => {
    const current = documents.filter((doc) => doc.meta.current);
    const source = showVersions ? documents : current;
    const needle = query.trim().toLocaleLowerCase();
    return source.filter(({ meta }) => !needle || [meta.title, meta.issuer, meta.documentNumber, meta.folder, meta.notes, meta.ocrText, ...meta.tags].some((value) => value?.toLocaleLowerCase().includes(needle)));
  }, [documents, query, showVersions]);

  const expiring = useMemo(() => documents.filter((doc) => doc.meta.current).map((doc) => ({ doc, days: expiryDays(doc.meta.expiryDate ?? '') }))
    .filter((entry): entry is { doc: SecureDocument; days: number } => entry.days !== null && entry.days <= 30)
    .sort((a, b) => a.days - b.days), [documents]);

  const beginNew = () => { setEditing(null); setVersionOf(null); setFile(null); setDraft(blankDraft()); setFormOpen(true); };
  const beginEdit = (doc: SecureDocument) => { setEditing(doc); setVersionOf(null); setFile(null); setDraft(asDraft(doc.meta)); setFormOpen(true); };
  const beginVersion = (doc: SecureDocument) => {
    setEditing(null); setVersionOf(doc); setFile(null); setDraft(asDraft(doc.meta)); setFormOpen(true);
    window.setTimeout(() => picker.current?.click(), 0);
  };
  const chooseFile = (next: File | null) => {
    setFile(next);
    if (next && !versionOf && !editing) setDraft((current) => ({ ...current, title: current.title || next.name.replace(/\.[^.]+$/, '') }));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!key || uploading) return;
    if (editing) {
      const generation = sensitiveGeneration.current;
      setUploading(true);
      try {
        const updated = await updateSecureDocument(editing, { ...editing.meta, ...asInput(draft, editing.meta.groupId, editing.meta.version, editing.meta.current) });
        if (generation !== sensitiveGeneration.current) return;
        setDocuments((current) => current.map((doc) => doc.row.id === editing.row.id ? updated : doc));
        setEditing(null); setFormOpen(false); toast('Document details updated and encrypted.');
      } catch (cause) { setError((cause as Error).message || 'Document details could not be saved.'); }
      finally { setUploading(false); }
      return;
    }
    if (!file) { setError('Choose a file or use the camera to add a document.'); return; }
    setUploading(true); setProgress(0); setError('');
    const generation = sensitiveGeneration.current;
    const controller = new AbortController(); uploadController.current = controller;
    try {
      const groupId = versionOf?.meta.groupId ?? `g_${randomToken(16)}`;
      const version = versionOf ? Math.max(...documents.filter((doc) => doc.meta.groupId === groupId).map((doc) => doc.meta.version)) + 1 : 1;
      const documentInput = { ...asInput(draft, groupId, version, true), linkedSecretIds: versionOf?.meta.linkedSecretIds ?? draft.linkedSecretIds, ocrText: draft.ocrText || versionOf?.meta.ocrText };
      const added = await uploadSecureDocument(file, documentInput, setProgress, controller.signal);
      if (generation !== sensitiveGeneration.current) return;
      let next = [...documents, added];
      if (versionOf) {
        for (const old of documents.filter((doc) => doc.meta.groupId === groupId && doc.meta.current)) {
          try {
            const changed = await updateSecureDocument(old, { ...old.meta, current: false });
            next = next.map((doc) => doc.row.id === old.row.id ? changed : doc);
          } catch { /* The new version is safely stored even if an older tab changed its marker. */ }
        }
      }
      setDocuments(next); setFile(null); setVersionOf(null); setFormOpen(false); setDraft(blankDraft()); toast(versionOf ? 'New document version uploaded.' : 'Document encrypted and added to Secure Vault.');
    } catch (cause) {
      if ((cause as Error).name !== 'AbortError') setError((cause as Error).message || 'The document could not be uploaded.');
    } finally { uploadController.current = null; setUploading(false); setProgress(0); }
  };

  const restoreVersion = async (doc: SecureDocument) => {
    const group = documents.filter((item) => item.meta.groupId === doc.meta.groupId);
    let next = [...documents];
    for (const item of group) {
      if (item.meta.current === (item.row.id === doc.row.id)) continue;
      const updated = await updateSecureDocument(item, { ...item.meta, current: item.row.id === doc.row.id });
      next = next.map((row) => row.row.id === item.row.id ? updated : row);
    }
    setDocuments(next); toast(`Version ${doc.meta.version} restored.`);
  };

  const moveToTrash = async (doc: SecureDocument) => {
    try {
      await trashSecureDocument(doc);
      setDocuments((current) => current.filter((item) => item.row.id !== doc.row.id));
      toast('Document moved to Secure Vault trash.');
    } catch (cause) { setError((cause as Error).message || 'The document could not be moved to trash.'); }
  };

  const openShare = async (doc: SecureDocument) => {
    setShareTarget(doc); setShareUrl(''); setSharePassword(''); setOneTime(false); setAllowDownload(false); setWatermark(true);
    try { setShares((await listSecureDocumentShares()).shares); } catch { /* Link creation remains available if listing fails. */ }
  };

  const createLink = async () => {
    if (!shareTarget) return;
    const generation = sensitiveGeneration.current;
    setShareBusy(true); setError('');
    try {
      const url = await createSecureDocumentShare(shareTarget, { expiresInHours: shareHours, password: sharePassword, oneTime, watermark, allowDownload });
      if (generation !== sensitiveGeneration.current) return;
      setShareUrl(url); setShares((await listSecureDocumentShares()).shares); setSharePassword('');
      toast('Secure link created. Anyone with it can view this document until it expires.');
    } catch (cause) { setError((cause as Error).message || 'The secure link could not be created.'); }
    finally { setShareBusy(false); }
  };

  const copyLink = async (url: string) => {
    try { await copySecureValue(url); toast('Secure link copied. Moments will try to clear it when the Secure Vault locks or after 30 seconds.'); }
    catch { toast('Clipboard access was denied. Select and copy the link manually.'); }
  };

  const recognizeText = async () => {
    if (!file?.type.startsWith('image/') || recognizing) return;
    const generation = ++ocrGeneration.current;
    setRecognizing(true); setError('');
    try {
      const { createWorker } = await import('tesseract.js');
      const worker = await createWorker('eng');
      if (generation !== ocrGeneration.current) { await worker.terminate(); return; }
      ocrWorker.current = worker;
      const result = await worker.recognize(file);
      if (generation !== ocrGeneration.current) { await worker.terminate(); return; }
      setDraft((value) => ({ ...value, ocrText: result.data.text.slice(0, 100_000) }));
      await worker.terminate();
      ocrWorker.current = null;
      toast('Text recognized on this device and will be encrypted with the document.');
    } catch {
      setError('On-device text recognition failed. The document was not sent to an OCR service.');
    } finally { ocrWorker.current = null; setRecognizing(false); }
  };

  const onFiles = (files: FileList | null) => { if (files?.[0]) chooseFile(files[0]); };

  return <div className="mt-7 space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="text-[18px] font-bold text-fg">Confidential documents</h2><p className="mt-1 text-sm text-muted">Encrypted in this browser with a key separate from your library.</p></div>
      <div className="flex flex-wrap gap-2">
        {!trashView && <Button icon={Plus} variant="primary" onClick={beginNew}>Add document</Button>}
        <Button icon={trashView ? FileText : Trash2} onClick={() => { setTrashView((value) => !value); setFile(null); setFormOpen(false); setEditing(null); setVersionOf(null); setDraft(blankDraft()); }}>{trashView ? 'Documents' : 'Trash'}</Button>
      </div>
    </div>

    {!trashView && <label className="relative block min-w-0"><Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" /><input className="input w-full pl-10" placeholder="Search titles, issuers, tags and notes. Search stays in this browser." value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" /></label>}

    {!trashView && expiring.length > 0 && <section className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.07] p-4 sm:p-5"><div className="flex items-center gap-2 text-amber-600 dark:text-amber-400"><Calendar size={17} /><h3 className="font-semibold">Expiring soon</h3></div><div className="mt-3 flex flex-wrap gap-2">{expiring.map(({ doc, days }) => <span key={doc.row.id} className="rounded-full bg-surface px-3 py-1.5 text-xs font-medium text-fg">{doc.meta.title} · {days < 0 ? `${Math.abs(days)} days overdue` : days === 0 ? 'Expires today' : `${days} days`}</span>)}</div></section>}

    {!trashView && formOpen && <section className="rounded-[22px] border border-line bg-surface p-4 sm:p-6">
      <div className="flex items-start justify-between gap-4"><div><h3 className="font-semibold text-fg">{editing ? 'Edit document details' : versionOf ? `Upload a new version · ${versionOf.meta.title}` : 'Add a confidential document'}</h3><p className="mt-1 text-xs text-muted">Metadata and file contents are encrypted before leaving this browser.</p></div><button type="button" onClick={() => { setFile(null); setEditing(null); setVersionOf(null); setFormOpen(false); }} className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-2 text-muted hover:text-fg" aria-label="Close document form"><X size={17} /></button></div>
      {!editing && <div onDragOver={(event) => { event.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={(event) => { event.preventDefault(); setDragOver(false); onFiles(event.dataTransfer.files); }} onClick={() => !uploading && picker.current?.click()} className={`mt-4 flex cursor-pointer flex-col items-center rounded-2xl border border-dashed px-4 py-6 text-center transition-colors ${dragOver ? 'border-primary bg-primary-soft/50' : 'border-line bg-surface-2/50 hover:border-primary/50'}`}><UploadCloud size={24} className="text-primary" /><p className="mt-2 text-sm font-semibold text-fg">{file?.name ?? 'Drop a file here or choose one'}</p><p className="mt-1 text-xs text-muted">Camera capture is available on phones · file up to 5 GB</p><input ref={picker} type="file" capture="environment" className="sr-only" onClick={(event) => event.stopPropagation()} onChange={(event) => onFiles(event.target.files)} /></div>}
      <form onSubmit={(event) => void submit(event)} className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Document title"><input className="input" maxLength={200} required value={draft.title} onChange={(event) => setDraft((value) => ({ ...value, title: event.target.value }))} autoComplete="off" /></Field>
        <Field label="Document type"><select className="input" value={draft.documentType} onChange={(event) => setDraft((value) => ({ ...value, documentType: event.target.value as SecureDocumentType }))}>{DOC_TYPES.map(([type, label]) => <option key={type} value={type}>{label}</option>)}</select></Field>
        <Field label="Issuer"><input className="input" maxLength={160} value={draft.issuer} onChange={(event) => setDraft((value) => ({ ...value, issuer: event.target.value }))} autoComplete="off" /></Field>
        <Field label="Document number"><input className="input" maxLength={160} value={draft.documentNumber} onChange={(event) => setDraft((value) => ({ ...value, documentNumber: event.target.value }))} autoComplete="off" /></Field>
        <Field label="Issue date"><input className="input" type="date" value={draft.issueDate} onChange={(event) => setDraft((value) => ({ ...value, issueDate: event.target.value }))} /></Field>
        <Field label="Expiry date"><input className="input" type="date" value={draft.expiryDate} onChange={(event) => setDraft((value) => ({ ...value, expiryDate: event.target.value }))} /></Field>
        <Field label="Folder"><input className="input" maxLength={100} value={draft.folder} onChange={(event) => setDraft((value) => ({ ...value, folder: event.target.value }))} autoComplete="off" /></Field>
        <Field label="Tags · comma separated"><input className="input" maxLength={500} value={draft.tags} onChange={(event) => setDraft((value) => ({ ...value, tags: event.target.value }))} autoComplete="off" /></Field>
        <div className="sm:col-span-2"><Field label="Private notes"><textarea className="input min-h-24 resize-y" maxLength={10_000} value={draft.notes} onChange={(event) => setDraft((value) => ({ ...value, notes: event.target.value }))} autoComplete="off" /></Field></div>
        {secretOptions.length > 0 && <div className="sm:col-span-2"><p className="mb-2 text-[13px] font-semibold text-muted">Linked password entries</p><div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto rounded-xl border border-line bg-surface-2/50 p-2.5">{secretOptions.map((option) => <label key={option.id} className={`inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1.5 text-xs ${draft.linkedSecretIds.includes(option.id) ? 'bg-primary-soft text-primary' : 'bg-surface text-muted'}`}><input type="checkbox" checked={draft.linkedSecretIds.includes(option.id)} onChange={(event) => setDraft((value) => ({ ...value, linkedSecretIds: event.target.checked ? [...value.linkedSecretIds, option.id] : value.linkedSecretIds.filter((id) => id !== option.id) }))} /><span className="max-w-48 truncate">{option.name}</span></label>)}</div></div>}
        {!editing && file?.type.startsWith('image/') && <div className="flex flex-wrap items-center gap-3 sm:col-span-2"><Button type="button" size="sm" icon={recognizing ? Loader2 : Search} disabled={recognizing} onClick={() => void recognizeText()}>{recognizing ? 'Recognizing on this device…' : draft.ocrText ? 'Recognize text again' : 'Recognize text locally'}</Button>{draft.ocrText && <span className="text-xs text-muted">{draft.ocrText.length.toLocaleString()} characters · encrypted with this document</span>}</div>}
        {!editing && file && !file.type.startsWith('image/') && <p className="text-xs text-muted sm:col-span-2">OCR is available for image scans. PDF files remain encrypted and private, but are not rasterized for OCR.</p>}
        {uploading && !editing && <div className="sm:col-span-2"><div className="flex items-center justify-between text-xs text-muted"><span>Encrypting and uploading</span><span>{Math.round(progress * 100)}%</span></div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${progress * 100}%` }} /></div></div>}
        <div className="flex flex-wrap gap-2 sm:col-span-2"><Button type="submit" icon={uploading ? Loader2 : editing ? Check : ShieldCheck} variant="primary" disabled={uploading || (!editing && !file)}>{uploading ? 'Saving securely…' : editing ? 'Save details' : 'Encrypt and upload'}</Button>{uploading && !editing && <Button type="button" icon={X} onClick={() => uploadController.current?.abort()}>Cancel upload</Button>}</div>
      </form>
    </section>}

    {error && <div role="alert" className="flex items-start justify-between gap-4 rounded-2xl border border-danger/20 bg-danger/10 p-3.5 text-sm text-danger"><span>{error}</span><button type="button" onClick={() => setError('')} aria-label="Dismiss error"><X size={16} /></button></div>}

    {!trashView && !loading && <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-muted">{groups.length} {groups.length === 1 ? 'document' : 'documents'} · Private metadata is searched locally</p><button type="button" aria-pressed={showVersions} onClick={() => setShowVersions((value) => !value)} className="inline-flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-xs font-semibold text-muted hover:text-fg"><History size={15} />{showVersions ? 'Hide older versions' : 'Show all versions'}</button></div>}

    {loading ? <div className="flex items-center justify-center gap-2 rounded-2xl border border-line bg-surface p-10 text-sm text-muted"><Loader2 size={17} className="animate-spin" />Unlocking encrypted documents in memory…</div>
      : groups.length === 0 ? <div className="rounded-[22px] border border-dashed border-line bg-surface p-8 text-center"><span className="mx-auto grid size-12 place-items-center rounded-2xl bg-primary-soft text-primary"><LockKeyhole size={21} /></span><h3 className="mt-4 font-semibold text-fg">{trashView ? 'Secure trash is empty' : query ? 'No matching documents' : 'Keep important files private'}</h3><p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted">{trashView ? 'Deleted documents can be restored or permanently removed here.' : 'Passports, contracts, medical records and other confidential files stay outside your regular library and are encrypted with your Secure Vault key.'}</p>{!trashView && <Button className="mt-4" icon={Plus} variant="primary" onClick={beginNew}>Add your first document</Button>}</div>
        : <div className="grid gap-3 md:grid-cols-2">{groups.map((doc) => {
          const days = expiryDays(doc.meta.expiryDate ?? '');
          const typeLabel = DOC_TYPES.find(([type]) => type === doc.meta.documentType)?.[1] ?? 'Document';
          const versionCount = documents.filter((item) => item.meta.groupId === doc.meta.groupId).length;
          return <article key={doc.row.id} className="min-w-0 rounded-[20px] border border-line bg-surface p-4 sm:p-5"><div className="flex gap-3"><span className="grid size-11 shrink-0 place-items-center rounded-[15px] bg-primary-soft text-primary"><FileText size={20} /></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="truncate text-[14px] font-semibold text-fg">{doc.meta.title}</h3>{doc.meta.current && <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">Current</span>}<span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-medium text-muted">v{doc.meta.version}</span></div><p className="mt-1 truncate text-xs text-muted">{typeLabel}{doc.meta.issuer ? ` · ${doc.meta.issuer}` : ''} · {formatBytes(doc.row.size)}</p><p className="mt-1 truncate text-[11px] text-subtle">{doc.meta.folder || 'Secure documents'}{doc.meta.expiryDate ? ` · Expires ${doc.meta.expiryDate}` : ''}</p></div></div>
            {days !== null && days <= 30 && <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-600 dark:text-amber-400"><Clock size={13} />{days < 0 ? `Expired ${Math.abs(days)} days ago` : days === 0 ? 'Expires today' : `Expires in ${days} days`}</p>}
            <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">{trashView ? <><Button size="sm" onClick={async () => { await restoreSecureDocument(doc.row.id); setDocuments((rows) => rows.filter((item) => item.row.id !== doc.row.id)); }}>Restore</Button><Button size="sm" variant="danger" onClick={async () => { await purgeSecureDocument(doc.row.id); setDocuments((rows) => rows.filter((item) => item.row.id !== doc.row.id)); }}>Delete forever</Button></> : <><Button size="sm" variant="primary" icon={Download} onClick={() => openFilePreview([secureDocumentFile(doc)], 0)}>Open</Button><Button size="sm" icon={Share2} onClick={() => void openShare(doc)}>Share</Button><Button size="sm" icon={UploadCloud} onClick={() => beginVersion(doc)}>New version</Button><Button size="sm" onClick={() => beginEdit(doc)}>Details</Button>{versionCount > 1 && !doc.meta.current && <Button size="sm" icon={History} onClick={() => void restoreVersion(doc)}>Restore version</Button>}<Button size="sm" icon={Trash2} onClick={() => void moveToTrash(doc)}>Trash</Button></>}</div>
          </article>;
        })}</div>}

    {!trashView && shares.length > 0 && <section className="rounded-[22px] border border-line bg-surface p-4 sm:p-5"><h3 className="font-semibold text-fg">Secure links</h3><p className="mt-1 text-xs text-muted">The link key stays in the URL fragment or the password-protected wrapper; the server stores ciphertext only.</p><div className="mt-3 divide-y divide-line">{shares.map((share) => <div key={share.id} className="flex min-w-0 flex-wrap items-center gap-2 py-3"><div className="min-w-0 flex-1"><p className="truncate text-xs font-medium text-fg">{share.consumed ? 'One-time link opened' : share.revoked ? 'Revoked link' : 'Secure document link'} · {new Date(share.expiresAt).toLocaleDateString()}</p><p className="mt-1 truncate text-[11px] text-muted">{share.views} views{share.oneTime ? ' · One-time' : ''}{share.watermark ? ' · Watermarked' : ''}</p></div>{!share.revoked && !share.consumed && <Button size="sm" onClick={() => void copyLink(share.url)}>Copy link</Button>}{!share.revoked && <Button size="sm" variant="danger" icon={Trash2} onClick={async () => { await revokeSecureDocumentShare(share.id); setShares((rows) => rows.map((row) => row.id === share.id ? { ...row, revoked: true } : row)); }}>Revoke</Button>}</div>)}</div></section>}

    {shareTarget && <section className="fixed inset-x-3 bottom-3 z-[74] mx-auto max-h-[min(85dvh,680px)] max-w-xl overflow-auto rounded-[24px] border border-line bg-surface p-5 shadow-2xl sm:inset-x-auto sm:bottom-6 sm:right-6 sm:w-[min(100%-3rem,520px)] sm:p-6"><div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold text-fg">Share “{shareTarget.meta.title}” securely</h3><p className="mt-1 text-xs text-muted">Recipients can still take screenshots or photographs of the screen.</p></div><button type="button" onClick={() => { setShareTarget(null); setShareUrl(''); }} aria-label="Close secure share" className="grid size-9 place-items-center rounded-xl bg-surface-2 text-muted"><X size={17} /></button></div>
      {!shareUrl ? <div className="mt-4 space-y-3"><Field label="Link expires after"><select className="input" value={shareHours} onChange={(event) => setShareHours(Number(event.target.value))}><option value={1}>1 hour</option><option value={6}>6 hours</option><option value={24}>1 day</option><option value={72}>3 days</option><option value={168}>7 days</option></select></Field><Field label="Optional link password"><input className="input" type="password" autoComplete="new-password" value={sharePassword} onChange={(event) => setSharePassword(event.target.value)} /></Field><label className="flex items-start gap-2.5 text-xs text-muted"><input type="checkbox" checked={oneTime} onChange={(event) => setOneTime(event.target.checked)} /><span>One-time view. The first successful open receives a private view token; later link opens are blocked.</span></label><label className="flex items-start gap-2.5 text-xs text-muted"><input type="checkbox" checked={watermark} onChange={(event) => setWatermark(event.target.checked)} /><span>Show a visible “Shared by @owner” watermark.</span></label><label className="flex items-start gap-2.5 text-xs text-muted"><input type="checkbox" checked={allowDownload} onChange={(event) => setAllowDownload(event.target.checked)} /><span>Show the download action to the recipient.</span></label><Button className="w-full" icon={shareBusy ? Loader2 : Share2} variant="primary" disabled={shareBusy} onClick={() => void createLink()}>{shareBusy ? 'Creating encrypted link…' : 'Create secure link'}</Button></div>
        : <div className="mt-4 space-y-3"><p className="text-sm text-muted">Copy and send this link. {oneTime ? 'It can be opened once.' : 'It expires automatically.'}</p><div className="break-all rounded-xl border border-line bg-surface-2 p-3 text-xs text-fg">{shareUrl}</div><Button className="w-full" icon={Check} variant="primary" onClick={() => void copyLink(shareUrl)}>Copy secure link</Button><p className="text-[11px] leading-relaxed text-muted">If you enabled a password, send it to the recipient separately.</p></div>}
    </section>}
  </div>;
}
