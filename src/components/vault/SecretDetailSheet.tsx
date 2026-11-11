import { useEffect, useState, type ReactNode } from 'react';
import { Copy, History, Loader2, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { QrCode } from '../sharing/QrCode';
import { renderMarkdown } from '../files/renderers';
import { copySecureValue, registerSecureVaultClearer, useSecureVault } from '../../services/secureVault';
import { generateTotpCode, openSecretEnvelope, type SecretEntry } from '../../services/secrets';
import { fetchSecretVersions, updateSecretRecord, type SecretRecord } from '../../services/secretRepository';

export interface DecryptedSecret { record: SecretRecord; entry: SecretEntry }
function SecretValue({ label, value, hidden = false, onCopy }: { label: string; value: string; hidden?: boolean; onCopy: () => void }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const unregister = registerSecureVaultClearer(() => setVisible(false));
    return () => { unregister(); };
  }, []);
  if (!value) return null;
  return <div className="min-w-0 rounded-xl bg-surface-2 px-3.5 py-3">
    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p>
    <div className="mt-1.5 flex min-w-0 items-start gap-2">
      <span className="min-w-0 flex-1 break-all font-mono text-[13px] leading-relaxed text-fg" aria-hidden={hidden && !visible}>{hidden && !visible ? <span aria-hidden="true">••••••••••••</span> : value}</span>
      {hidden && <button type="button" className="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-fg/[0.06]" onClick={() => setVisible((state) => !state)} aria-label={visible ? `Hide ${label}` : `Reveal ${label}`}>{visible ? 'Hide' : 'Show'}</button>}
      <button type="button" className="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-fg/[0.06]" onClick={onCopy} aria-label={`Copy ${label}`} title="Copy"><Copy size={15} /></button>
    </div>
  </div>;
}
function PlainValue({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return <div className="rounded-xl bg-surface-2 px-3.5 py-3"><p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p><p className="mt-1.5 break-words text-[14px] leading-relaxed text-fg">{value}</p></div>;
}
function WifiQr({ entry }: { entry: Extract<SecretEntry, { type: 'wifi' }> }) {
  const escape = (value: string) => value.replace(/[\\;,:"$]/g, '\\$&');
  const security = entry.security === 'other' ? entry.customSecurity : entry.security;
  const value = `WIFI:T:${entry.security === 'none' ? 'nopass' : escape(security)};S:${escape(entry.ssid)};P:${escape(entry.password)};;`;
  return <div className="flex flex-col items-center gap-3 rounded-2xl bg-surface-2 p-4"><QrCode value={value} size={150} /><p className="text-center text-xs text-muted">Scan to join this Wi-Fi network. Anyone who sees the code can use the password.</p></div>;
}

export function SecretDetailSheet({ selected, open, inTrash, onClose, onEdit, onTrash, onRestore, onChanged, onCopied }: { selected: DecryptedSecret | null; open: boolean; inTrash: boolean; onClose: () => void; onEdit: (value: DecryptedSecret) => void; onTrash: (value: DecryptedSecret) => void; onRestore: (value: DecryptedSecret) => void; onChanged: (value: DecryptedSecret) => void; onCopied: () => void }) {
  const key = useSecureVault((state) => state.key);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<Array<{ revision: number; createdAt: number; entry: SecretEntry }> | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [totp, setTotp] = useState('');
  const [totpRemaining, setTotpRemaining] = useState(0);
  const entry = selected?.entry;
  const record = selected?.record;
  const copy = (value: string) => { void copySecureValue(value).then(onCopied); };

  useEffect(() => {
    if (!entry || entry.type !== 'login' || !entry.totpSecret) { setTotp(''); setTotpRemaining(0); return; }
    let active = true;
    const tick = () => {
      const seconds = Math.floor(Date.now() / 1000);
      setTotpRemaining(entry.totpPeriod - (seconds % entry.totpPeriod));
      void generateTotpCode(entry.totpSecret, { algorithm: entry.totpAlgorithm, digits: entry.totpDigits, period: entry.totpPeriod })
        .then((value) => active && setTotp(value), () => active && setTotp(''));
    };
    tick(); const timer = window.setInterval(tick, 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [entry]);

  useEffect(() => {
    if (!historyOpen || !record || !key) return;
    let active = true;
    setHistoryBusy(true); setHistory(null);
    void fetchSecretVersions(record.id).then(async (versions) => {
      const opened = await Promise.all(versions.map(async (version) => ({ revision: version.revision, createdAt: version.createdAt, entry: await openSecretEnvelope({ id: record.id, encData: version.encData, wrappedKey: record.wrappedKey }, key) })));
      if (active) setHistory(opened);
    }).catch(() => { if (active) setHistory([]); }).finally(() => active && setHistoryBusy(false));
    return () => { active = false; };
  }, [historyOpen, record, key]);

  const toggleUsed = async (index: number, used: boolean) => {
    if (!selected || selected.entry.type !== 'recovery_codes' || !key) return;
    const codes = selected.entry.codes.map((code, i) => i === index ? { ...code, used } : code);
    const next = { ...selected.entry, codes };
    try {

      const updated = await updateSecretRecord(selected.record, next, key);
      onChanged({ record: updated, entry: next });
    } catch { /* Keep the checkbox state unchanged if the encrypted update failed. */ }
  };

  if (!selected || !entry || !record) return <Sheet open={false} onClose={onClose} />;
  const values: ReactNode[] = [];
  switch (entry.type) {
    case 'login':
      values.push(<PlainValue key="user" label="Username" value={entry.usernames.join(', ')} />);
      values.push(<SecretValue key="pass" label="Password" value={entry.password} hidden onCopy={() => copy(entry.password)} />);
      entry.urls.forEach((url, index) => values.push(<PlainValue key={`url${index}`} label={`Website · ${url.matchRule}`} value={url.url} />));
      entry.customFields.forEach((field, index) => values.push(<SecretValue key={`custom${index}`} label={field.label} value={field.value} hidden={field.type === 'hidden'} onCopy={() => copy(field.value)} />));
      if (entry.totpSecret) values.push(<div key="totp"><SecretValue label="Current authenticator code" value={totp} hidden onCopy={() => copy(totp)} /><div className="mt-2 flex items-center justify-end gap-2 text-xs text-muted"><svg className="size-8 -rotate-90" viewBox="0 0 36 36" role="progressbar" aria-label={'Authenticator code refreshes in ' + totpRemaining + ' seconds'} aria-valuemin={0} aria-valuemax={entry.totpPeriod} aria-valuenow={totpRemaining}><circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeWidth="3" opacity=".18" /><circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray="100" strokeDashoffset={100 - (totpRemaining / entry.totpPeriod) * 100} className="text-primary" pathLength="100" /></svg><span>New code in {totpRemaining}s</span></div></div>);
      break;
    case 'api_key':
      values.push(<PlainValue key="service" label="Service" value={entry.service} />);
      values.push(<PlainValue key="environment" label="Environment" value={entry.environment === 'custom' ? entry.customEnvironment : entry.environment} />);
      entry.pairs.forEach((pair, index) => values.push(<SecretValue key={`pair${index}`} label={pair.label} value={pair.value} hidden onCopy={() => copy(pair.value)} />));
      values.push(<PlainValue key="scopes" label="Scopes" value={entry.scopes.join(', ')} />);
      values.push(<PlainValue key="dates" label="Created · Rotated · Expires" value={[entry.createdOn, entry.rotatedOn, entry.expiresOn].filter(Boolean).join(' · ')} />);
      values.push(<PlainValue key="docs" label="Documentation URL" value={entry.docsUrl} />);
      break;
    case 'ssh_key':
      values.push(<SecretValue key="private" label="Private key" value={entry.privateKey} hidden onCopy={() => copy(entry.privateKey)} />);
      values.push(<PlainValue key="public" label="Public key" value={entry.publicKey} />);
      values.push(<SecretValue key="phrase" label="Passphrase" value={entry.passphrase} hidden onCopy={() => copy(entry.passphrase)} />);
      values.push(<SecretValue key="fingerprint" label="Fingerprint" value={entry.fingerprint} onCopy={() => copy(entry.fingerprint)} />);
      values.push(<PlainValue key="hosts" label="Hosts" value={entry.hosts.join(', ')} />);
      break;
    case 'secure_note':
      values.push(<article key="body" className="md-preview rounded-xl bg-surface-2 p-4" dangerouslySetInnerHTML={{ __html: renderMarkdown(entry.body) }} />);
      break;
    case 'payment_card':
      values.push(<PlainValue key="holder" label="Cardholder" value={entry.cardholder} />);
      values.push(<SecretValue key="number" label="Card number" value={entry.number} hidden onCopy={() => copy(entry.number)} />);
      values.push(<PlainValue key="expiry" label="Expiry" value={[entry.expiryMonth, entry.expiryYear].filter(Boolean).join('/')} />);
      values.push(<SecretValue key="cvv" label="CVV" value={entry.cvv} hidden onCopy={() => copy(entry.cvv)} />);
      values.push(<PlainValue key="billing" label="Billing note" value={entry.billingNote} />);
      break;
    case 'identity':
      values.push(<PlainValue key="legal" label="Legal name" value={entry.legalName} />);
      values.push(<PlainValue key="address" label="Address" value={entry.address} />);
      values.push(<PlainValue key="phone" label="Phone" value={entry.phone} />);
      values.push(<PlainValue key="email" label="Email" value={entry.email} />);
      entry.idNumbers.forEach((pair, index) => values.push(<SecretValue key={`id${index}`} label={pair.label} value={pair.value} hidden onCopy={() => copy(pair.value)} />));
      break;
    case 'wifi':
      values.push(<PlainValue key="ssid" label="Network name" value={entry.ssid} />);
      values.push(<PlainValue key="security" label="Security" value={entry.security === 'other' ? entry.customSecurity : entry.security} />);
      values.push(<SecretValue key="wifi-password" label="Password" value={entry.password} hidden onCopy={() => copy(entry.password)} />);
      if (entry.ssid) values.push(<WifiQr key="qr" entry={entry} />);
      break;
    case 'recovery_codes':
      entry.codes.forEach((code, index) => values.push(<div key={`code${index}`} className="flex items-center gap-3 rounded-xl bg-surface-2 px-3 py-2"><input type="checkbox" checked={code.used} onChange={(event) => void toggleUsed(index, event.target.checked)} aria-label={`Mark recovery code ${index + 1} used`} className="size-4 shrink-0 accent-primary" /><SecretValue label={`Recovery code ${index + 1}${code.used ? ' · used' : ''}`} value={code.value} hidden onCopy={() => copy(code.value)} /></div>));
      break;
  }

  return <Sheet open={open} onClose={() => { setHistoryOpen(false); onClose(); }} size="md" title={entry.name} description={[entry.type.replaceAll('_', ' '), entry.folder].filter(Boolean).join(' · ')} footer={<><Button icon={History} onClick={() => setHistoryOpen((state) => !state)}>{historyOpen ? 'Hide history' : 'Password history'}</Button>{inTrash ? <Button variant="primary" icon={RotateCcw} onClick={() => onRestore(selected)}>Restore</Button> : <><Button variant="danger" icon={Trash2} onClick={() => onTrash(selected)}>Move to trash</Button><Button variant="primary" icon={Pencil} onClick={() => onEdit(selected)}>Edit</Button></>}</>}>
    {historyOpen ? <div className="space-y-3">
      <h3 className="font-semibold text-fg">Previous versions</h3>
      {historyBusy && <div className="flex items-center gap-2 text-sm text-muted"><Loader2 size={16} className="animate-spin" />Loading encrypted history…</div>}
      {!historyBusy && history?.length === 0 && <p className="rounded-xl bg-surface-2 p-4 text-sm text-muted">No saved versions yet. Each edit adds the previous encrypted entry here.</p>}
      {history?.map((version) => <div key={version.revision} className="rounded-2xl border border-line bg-surface p-4"><div className="flex items-center justify-between gap-3"><p className="font-semibold text-fg">Revision {version.revision}</p><span className="text-xs text-muted">{new Date(version.createdAt).toLocaleString()}</span></div>{version.entry.type === 'login' && <SecretValue label="Previous password" value={version.entry.password} hidden onCopy={() => copy(version.entry.type === 'login' ? version.entry.password : '')} />}</div>)}
    </div> : <div className="space-y-3">
      {values.length > 0 ? values : <p className="rounded-xl bg-surface-2 p-4 text-sm text-muted">This entry has no details yet.</p>}
      {entry.notes && <div className="rounded-xl bg-surface-2 p-4"><p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Notes</p><pre className="mt-2 whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-fg">{entry.notes}</pre></div>}
      {entry.tags.length > 0 && <div className="flex flex-wrap gap-2">{entry.tags.map((tag) => <span key={tag} className="rounded-full bg-primary-soft px-2.5 py-1 text-xs font-medium text-primary">{tag}</span>)}</div>}
    </div>}
  </Sheet>;
}