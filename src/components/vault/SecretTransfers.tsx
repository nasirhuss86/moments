import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, FileUp, Loader2, Upload } from '../ui/icons';
import { Button } from '../ui/Button';
import { Field } from '../ui/Dialogs';
import { Sheet } from '../ui/Sheet';
import type { SecretEntry, SecretImportFormat } from '../../services/secrets';
import { findSecretDuplicates, parseSecretImport } from '../../services/secrets';
import { decryptSecretsExport, encryptSecretsExport, secretsToCsv, validateExportPassword } from '../../services/secretExport';
import { derivePasswordKeys } from '../../services/vault';
import { post } from '../../services/api';
import { stepUpWithAuthKey } from '../../services/stepUp';
import { registerSecureObjectUrl } from '../../services/secureVault';
import type { Account } from '../../types';

const IMPORT_FORMATS: Array<[SecretImportFormat | 'moments-secrets', string]> = [
  ['bitwarden-json', 'Bitwarden JSON'], ['bitwarden-csv', 'Bitwarden CSV'], ['onepassword-csv', '1Password CSV'],
  ['browser-csv', 'Chrome / Edge / Brave CSV'], ['firefox-csv', 'Firefox CSV'], ['keepass-csv', 'KeePass CSV'],
  ['keepass-xml', 'KeePass XML'], ['env', '.env file'], ['moments-secrets', 'Encrypted Moments export'],
];
interface PreviewRow { entry: SecretEntry; duplicate: boolean; selected: boolean }
export function SecretImportSheet({ open, existing, onClose, onImport }: { open: boolean; existing: SecretEntry[]; onClose: () => void; onImport: (entries: SecretEntry[]) => Promise<void> }) {
  const [format, setFormat] = useState<SecretImportFormat | 'moments-secrets'>('bitwarden-json');
  const [envMode, setEnvMode] = useState<'bundle' | 'per-variable'>('bundle');
  const [file, setFile] = useState<File | null>(null);
  const [exportPassword, setExportPassword] = useState('');
  const [preview, setPreview] = useState<PreviewRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const duplicates = useMemo(() => findSecretDuplicates(preview.map((row) => row.entry), existing), [preview, existing]);
  useEffect(() => { if (!open) { setFile(null); setExportPassword(''); setPreview([]); setError(''); setBusy(false); } }, [open]);

  const readPreview = async () => {
    if (!file) { setError('Choose a file to preview.'); return; }
    setBusy(true); setError(''); setPreview([]);
    try {
      const text = await file.text();
      const entries = format === 'moments-secrets' ? await decryptSecretsExport(text, exportPassword) : parseSecretImport(format, text, envMode);
      if (!entries.length) { setError('No supported entries were found in this file.'); return; }
      const duplicateFlags = findSecretDuplicates(entries, existing);
      setPreview(entries.map((entry, index) => ({ entry, duplicate: duplicateFlags[index], selected: !duplicateFlags[index] })));
      setExportPassword('');
    } catch (cause) { setError((cause as Error).message || 'This file could not be read.'); }
    finally { setBusy(false); }
  };
  const runImport = async () => {
    const selected = preview.filter((row) => row.selected).map((row) => row.entry);
    if (!selected.length) { setError('Select at least one entry to import.'); return; }
    setBusy(true); setError('');
    try { await onImport(selected); onClose(); }
    catch (cause) { setError((cause as Error).message || 'Some entries could not be imported.'); }
    finally { setBusy(false); }
  };
  const setSelected = (index: number, selected: boolean) => setPreview((rows) => rows.map((row, i) => i === index ? { ...row, selected } : row));

  return <Sheet open={open} onClose={onClose} size="md" title="Import secure entries" description="Files are parsed in this browser. Imported values are encrypted before upload." footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" icon={busy ? Loader2 : Upload} disabled={busy || preview.length === 0} onClick={() => void runImport()}>{busy ? 'Encrypting and importing…' : `Import ${preview.filter((row) => row.selected).length} entries`}</Button></>}>
    <div className="space-y-4">
      <Field label="File format"><select className="input" value={format} onChange={(event) => { setFormat(event.target.value as typeof format); setPreview([]); setError(''); }}>
        {IMPORT_FORMATS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></Field>
      {format === 'env' && <Field label="Import .env variables as"><select className="input" value={envMode} onChange={(event) => setEnvMode(event.target.value as typeof envMode)}><option value="bundle">One API key entry with all variables</option><option value="per-variable">One API key entry per variable</option></select></Field>}
      {format === 'moments-secrets' && <Field label="Export password"><input className="input" type="password" autoComplete="off" value={exportPassword} onChange={(event) => setExportPassword(event.target.value)} /></Field>}
      <Field label="Choose file"><input className="input file:mr-3 file:rounded-full file:border-0 file:bg-primary-soft file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary" type="file" accept=".json,.csv,.xml,.env,.txt,.moments-secrets" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setPreview([]); setError(''); }} /></Field>
      <Button icon={FileUp} onClick={() => void readPreview()} disabled={!file || busy || (format === 'moments-secrets' && !exportPassword)}>Preview entries</Button>
      {error && <p role="alert" className="rounded-xl bg-danger/10 p-3 text-[13px] text-danger">{error}</p>}
      {preview.length > 0 && <div className="overflow-hidden rounded-2xl border border-line">
        <div className="flex items-center justify-between gap-3 bg-surface-2 px-4 py-3 text-xs font-semibold text-muted"><span>{preview.length} entries · {duplicates.filter(Boolean).length} possible duplicates</span><span>Duplicates are unchecked</span></div>
        <div className="max-h-[38dvh] divide-y divide-line overflow-y-auto">
          {preview.map((row, index) => <label key={`${row.entry.type}-${index}`} className="flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-fg/[0.03]"><input type="checkbox" checked={row.selected} onChange={(event) => setSelected(index, event.target.checked)} className="mt-1 accent-primary" /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-fg">{row.entry.name || 'Untitled entry'}</span><span className="mt-0.5 block text-xs capitalize text-muted">{row.entry.type.replaceAll('_', ' ')}{row.duplicate ? ' · possible duplicate' : ''}</span></span></label>)}
        </div>
      </div>}
    </div>
  </Sheet>;
}

function downloadText(text: string, filename: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const revoke = registerSecureObjectUrl(url);
  const link = document.createElement('a'); link.href = url; link.download = filename; link.style.display = 'none';
  document.body.appendChild(link); link.click(); link.remove(); window.setTimeout(revoke, 2000);
}
export function SecretExportSheet({ open, mode, entries, account, onClose, onDone }: { open: boolean; mode: 'encrypted' | 'csv'; entries: SecretEntry[]; account: Account | null; onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (!open) { setPassword(''); setConfirm(''); setError(''); setBusy(false); } }, [open]);

  const exportFile = async () => {
    setError('');
    const validationError = validateExportPassword(mode, password, confirm);
    if (validationError) { setError(validationError); return; }
    setBusy(true);
    try {
      let content: string; let filename: string; let mime: string;
      if (mode === 'encrypted') {
        content = await encryptSecretsExport(entries, password);
        filename = `moments-secrets-${new Date().toISOString().slice(0, 10)}.moments-secrets`;
        mime = 'application/vnd.moments.secrets+json';
      } else {
        if (!account?.username) throw new Error('Sign in again before exporting.');
        const kdf = await post<{ kdfSalt: string; kdfIterations: number }>('/auth/prelogin', { username: account.username });
        const { authKey } = await derivePasswordKeys(password, kdf.kdfSalt, kdf.kdfIterations);
        // Counts as the step-up the export needs (asks for a 2FA code if enabled).
        await stepUpWithAuthKey(authKey);
        content = secretsToCsv(entries);
        filename = `moments-secrets-${new Date().toISOString().slice(0, 10)}.csv`;
        mime = 'text/csv;charset=utf-8';
      }
      await post('/me/security/events', { type: 'secure_vault_export' });
      downloadText(content, filename, mime);
      onDone(); onClose();
    } catch (cause) { setError((cause as Error).message || 'The export could not be created.'); }
    finally { setBusy(false); }
  };

  return <Sheet open={open} onClose={onClose} size="sm" title={mode === 'encrypted' ? 'Export encrypted backup' : 'Export plain CSV'} description={mode === 'encrypted' ? 'Protect the file with a separate export password. Moments never receives this password.' : 'This file contains readable secrets. Save it only in a trusted place and delete it when finished.'} footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant={mode === 'csv' ? 'danger' : 'primary'} icon={busy ? Loader2 : Download} disabled={busy} onClick={() => void exportFile()}>{busy ? 'Preparing export…' : 'Export file'}</Button></>}>
    <div className="space-y-4">
      {mode === 'csv' && <div className="flex gap-3 rounded-2xl border border-danger/25 bg-danger/10 p-4 text-[13px] leading-relaxed text-danger"><AlertTriangle size={17} className="mt-0.5 shrink-0" /><p>Plain CSV is not encrypted. Retype your Moments account password to confirm, then protect or delete the file immediately.</p></div>}
      {mode === 'encrypted' && <p className="rounded-xl bg-surface-2 p-3 text-xs leading-relaxed text-muted">The export uses PBKDF2-SHA256 with a separate random salt and AES-256-GCM. Keep the export password separately; it cannot be recovered.</p>}
      <Field label={mode === 'csv' ? 'Moments account password' : 'Export password'}><input className="input" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} /></Field>
      {mode === 'encrypted' && <Field label="Confirm export password"><input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} /></Field>}
      {error && <p role="alert" className="rounded-xl bg-danger/10 p-3 text-[13px] text-danger">{error}</p>}
    </div>
  </Sheet>;
}