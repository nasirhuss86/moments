import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { AlertTriangle, Camera, Check, Eye, EyeOff, KeyRound, Loader2, RefreshCw, WandSparkles } from 'lucide-react';
import { Button } from '../ui/Button';
import { Field } from '../ui/Dialogs';
import { Sheet } from '../ui/Sheet';
import { useSecureVault } from '../../services/secureVault';
import { randomToken } from '../../services/vault';
import type { SecretEntry, SecretKind } from '../../services/secrets';
import { computeSshFingerprint, generatePassword, generatePassphrase, passwordEntropyBits, passphraseEntropyBits, parseOtpAuthUri, openSecretEnvelope, parseSecretUrls, parseSecretCustomFields } from '../../services/secrets';
import { createSecretRecord, SecretConflictError, updateSecretRecord, type SecretRecord } from '../../services/secretRepository';

type QrDetectorConstructor = new (options: { formats: string[] }) => {
  detect(source: ImageBitmap): Promise<Array<{ rawValue: string }>>;
};
export function createEmptySecret(type: SecretKind = 'login'): SecretEntry {
  const base = { name: '', folder: '', tags: [] as string[], favorite: false, notes: '' };
  switch (type) {
    case 'login': return { ...base, type, usernames: [''], password: '', urls: [], totpSecret: '', totpAlgorithm: 'SHA1', totpDigits: 6, totpPeriod: 30, customFields: [] };
    case 'api_key': return { ...base, type, service: '', environment: 'prod', customEnvironment: '', pairs: [{ label: '', value: '' }], scopes: [], createdOn: '', rotatedOn: '', expiresOn: '', docsUrl: '' };
    case 'ssh_key': return { ...base, type, privateKey: '', publicKey: '', passphrase: '', fingerprint: '', hosts: [] };
    case 'secure_note': return { ...base, type, body: '' };
    case 'payment_card': return { ...base, type, cardholder: '', number: '', expiryMonth: '', expiryYear: '', cvv: '', billingNote: '' };
    case 'identity': return { ...base, type, legalName: '', address: '', phone: '', email: '', idNumbers: [] };
    case 'wifi': return { ...base, type, ssid: '', password: '', security: 'WPA', customSecurity: '' };
    case 'recovery_codes': return { ...base, type, service: '', codes: [] };
  }
}

export function luhnValid(value: string) {
  const digits = value.replace(/[\s-]/g, '');
  if (!/^\d{12,19}$/.test(digits)) return false;
  let sum = 0; let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i]);
    if (double) { digit *= 2; if (digit > 9) digit -= 9; }
    sum += digit; double = !double;
  }
  return sum % 10 === 0;
}

function TextField({ label, value, onChange, placeholder, type = 'text', autoComplete = 'off', inputMode }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; type?: string; autoComplete?: string; inputMode?: 'text' | 'email' | 'numeric' | 'url' }) {
  return <Field label={label}><input className="input w-full" type={type} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} autoComplete={autoComplete} inputMode={inputMode} /></Field>;
}
function AreaField({ label, value, onChange, rows = 4, placeholder }: { label: string; value: string; onChange: (value: string) => void; rows?: number; placeholder?: string }) {
  return <Field label={label}><textarea className="input min-h-24 w-full resize-y py-3" value={value} onChange={(event) => onChange(event.target.value)} rows={rows} placeholder={placeholder} autoComplete="off" /></Field>;
}
function SecretInput({ label, value, onChange, multiline = false, rows = 4, placeholder }: { label: string; value: string; onChange: (value: string) => void; multiline?: boolean; rows?: number; placeholder?: string }) {
  const [visible, setVisible] = useState(false);
  return <Field label={label}><div className="relative">
    {multiline ? <textarea className="input min-h-24 w-full resize-y py-3 pr-12 font-mono text-[13px]" rows={rows} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} autoComplete="off" /> : <input className="input w-full pr-12 font-mono" type={visible ? 'text' : 'password'} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} autoComplete="off" />}
    <button type="button" className="absolute right-2 top-2.5 grid size-8 place-items-center rounded-xl text-muted hover:bg-fg/[0.06] hover:text-fg" aria-label={visible ? `Hide ${label}` : `Show ${label}`} onClick={() => setVisible((current) => !current)}>{visible ? <EyeOff size={16} /> : <Eye size={16} />}</button>
  </div></Field>;
}
function LinesField({ label, values, onChange, placeholder }: { label: string; values: string[]; onChange: (values: string[]) => void; placeholder?: string }) {
  return <AreaField label={label} value={values.join('\n')} onChange={(text) => onChange(text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))} rows={3} placeholder={placeholder} />;
}
function parsePairs(value: string) {
  return value.split(/\r?\n/).map((line) => { const at = line.indexOf('='); return at < 0 ? { label: line.trim(), value: '' } : { label: line.slice(0, at).trim(), value: line.slice(at + 1) }; }).filter((pair) => pair.label || pair.value);
}
function formatSecretUrls(urls: Array<{ url: string; matchRule: 'domain' | 'exact' | 'hostname' }>) {
  return urls.map((item) => (item.matchRule === 'domain' ? '' : '[' + item.matchRule + '] ') + item.url).join('\n');
}
function formatSecretCustomFields(fields: Array<{ label: string; value: string; type: 'text' | 'hidden' | 'boolean' }>) {
  return fields.map((item) => (item.type === 'text' ? '' : '[' + item.type + '] ') + item.label + '=' + item.value).join('\n');
}function pairText(pairs: Array<{ label: string; value: string }>) { return pairs.map((pair) => `${pair.label}=${pair.value}`).join('\n'); }

function PasswordGenerator({ onGenerate }: { onGenerate: (value: string) => void }) {
  const [mode, setMode] = useState<'password' | 'phrase'>('password');
  const [length, setLength] = useState(20);
  const [lower, setLower] = useState(true);
  const [upper, setUpper] = useState(true);
  const [numbers, setNumbers] = useState(true);
  const [symbols, setSymbols] = useState(true);
  const [words, setWords] = useState(5);
  const [separator, setSeparator] = useState('-');
  const [capitalize, setCapitalize] = useState(false);
  const [appendNumber, setAppendNumber] = useState(false);
  const [error, setError] = useState('');
  const charset = (lower ? 26 : 0) + (upper ? 26 : 0) + (numbers ? 10 : 0) + (symbols ? 24 : 0);
  const bits = mode === 'password' ? passwordEntropyBits(length, charset) : passphraseEntropyBits(words, appendNumber);
  const create = () => {
    setError('');
    try {
      const value = mode === 'password'
        ? generatePassword({ length, lowercase: lower, uppercase: upper, numbers, symbols })
        : generatePassphrase({ words, separator, capitalize, includeNumber: appendNumber });
      onGenerate(value);
    } catch (cause) { setError((cause as Error).message); }
  };
  return <div className="rounded-2xl border border-line bg-surface-2 p-4">
    <div className="flex items-center justify-between gap-3"><h3 className="text-[14px] font-semibold text-fg">Password generator</h3><div className="flex rounded-xl bg-surface p-1"><button type="button" onClick={() => setMode('password')} className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${mode === 'password' ? 'bg-primary-soft text-primary' : 'text-muted'}`}>Password</button><button type="button" onClick={() => setMode('phrase')} className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${mode === 'phrase' ? 'bg-primary-soft text-primary' : 'text-muted'}`}>Passphrase</button></div></div>
    {mode === 'password' ? <div className="mt-3 space-y-3"><label className="flex items-center gap-3 text-[13px] text-muted">Length <input type="range" min={8} max={128} value={length} onChange={(event) => setLength(Number(event.target.value))} className="min-w-0 flex-1 accent-primary" /><span className="w-8 text-right font-mono text-fg">{length}</span></label><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[[lower, setLower, 'Lowercase'], [upper, setUpper, 'Uppercase'], [numbers, setNumbers, 'Numbers'], [symbols, setSymbols, 'Symbols']].map(([checked, setChecked, label]) => <label key={String(label)} className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={checked as boolean} onChange={(event) => (setChecked as (value: boolean) => void)(event.target.checked)} className="accent-primary" />{label as string}</label>)}</div></div> : <div className="mt-3 grid grid-cols-2 gap-3"><TextField label="Words (3–10)" value={String(words)} onChange={(value) => setWords(Number(value))} inputMode="numeric" /><TextField label="Separator" value={separator} onChange={setSeparator} /><label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={capitalize} onChange={(event) => setCapitalize(event.target.checked)} className="accent-primary" />Capitalize words</label><label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={appendNumber} onChange={(event) => setAppendNumber(event.target.checked)} className="accent-primary" />Add a number</label><p className="col-span-2 text-[11px] text-subtle">EFF large Diceware list · CC BY 3.0 US</p></div>}
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><span className="text-[12px] text-muted">Estimated entropy: <b className="text-fg">{Math.round(bits)} bits</b></span><Button size="sm" variant="primary" icon={WandSparkles} onClick={create}>Generate</Button></div>
    {error && <p className="mt-2 text-xs text-danger">{error}</p>}
  </div>;
}

interface ConflictChoice { record: SecretRecord; entry: SecretEntry }
interface EditorProps { open: boolean; initial: SecretEntry; record: SecretRecord | null; onClose: () => void; onSaved: (record: SecretRecord, entry: SecretEntry) => void; onKeepTheirs: (record: SecretRecord, entry: SecretEntry) => void }
export function SecretEditorSheet({ open, initial, record, onClose, onSaved, onKeepTheirs }: EditorProps) {
  const key = useSecureVault((state) => state.key);
  const [draft, setDraft] = useState<SecretEntry>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<ConflictChoice | null>(null);
  const [showGenerator, setShowGenerator] = useState(false);
  const [scanningQr, setScanningQr] = useState(false);
  const update = (patch: Partial<SecretEntry>) => setDraft((current) => ({ ...current, ...patch }) as SecretEntry);
  const scanTotpQr = async (file?: File) => {
    if (!file) return;
    const Detector = (window as unknown as { BarcodeDetector?: QrDetectorConstructor }).BarcodeDetector;
    if (!Detector) { setError('QR scanning is not supported in this browser. Paste the authenticator URI above.'); return; }
    setScanningQr(true); setError('');
    try {
      const image = await createImageBitmap(file);
      try {
        const result = (await new Detector({ formats: ['qr_code'] }).detect(image)).find((code) => code.rawValue.startsWith('otpauth://totp/'));
        if (!result) throw new Error('No authenticator QR found.');
        const parsed = parseOtpAuthUri(result.rawValue.trim());
        update({ totpSecret: parsed.secret, totpAlgorithm: parsed.algorithm, totpDigits: parsed.digits, totpPeriod: parsed.period });
      } finally { image.close(); }
    } catch {
      setError('Could not read an authenticator QR image. Paste its otpauth:// URI instead.');
    } finally { setScanningQr(false); }
  };
  useEffect(() => { if (open) { setDraft(initial); setError(''); setConflict(null); setShowGenerator(false); } }, [open, record?.id, initial]);

  const persist = async (base: SecretRecord | null, value: SecretEntry) => {
    if (!key) { setError('Secure Vault locked. Unlock it and try again.'); return; }
    if (!value.name.trim()) { setError('Add a name for this entry.'); return; }
    if (value.type === 'payment_card' && value.number.trim() && !luhnValid(value.number)) { setError('Check the card number. It does not pass validation.'); return; }
    setBusy(true); setError('');
    try {
      const saved = base ? await updateSecretRecord(base, value, key) : await createSecretRecord(`s_${randomToken(16)}`, value, key);
      onSaved(saved, value); onClose();
    } catch (cause) {
      if (cause instanceof SecretConflictError) {
        try { setConflict({ record: cause.current, entry: await openSecretEnvelope(cause.current, key) }); }
        catch { setError('The other device’s edit could not be opened. Refresh the vault and try again.'); }
      } else setError((cause as Error).message || 'The entry could not be saved.');
    } finally { setBusy(false); }
  };
  const submit = async (event: FormEvent) => { event.preventDefault(); setConflict(null); await persist(record, draft); };
  const keepMine = async () => { if (!conflict) return; const latest = conflict.record; setConflict(null); await persist(latest, draft); };
  const keepTheirs = () => { if (!conflict) return; onKeepTheirs(conflict.record, conflict.entry); onClose(); };
  const field = (label: string, value: string, onChange: (value: string) => void, type = 'text', inputMode?: 'text' | 'email' | 'numeric' | 'url') => <TextField key={label} label={label} value={value} onChange={onChange} type={type} inputMode={inputMode} />;
  const secret = (label: string, value: string, onChange: (value: string) => void, multiline = false) => <SecretInput key={label} label={label} value={value} onChange={onChange} multiline={multiline} />;
  const lineFields = (children: ReactNode) => <div className="grid gap-4 sm:grid-cols-2">{children}</div>;

  const typeOptions: Array<[SecretKind, string]> = [['login', 'Login'], ['api_key', 'API key / secret'], ['ssh_key', 'SSH key'], ['secure_note', 'Secure note'], ['payment_card', 'Payment card'], ['identity', 'Identity'], ['wifi', 'Wi-Fi'], ['recovery_codes', 'Recovery codes']];
  const body = (() => {
    switch (draft.type) {
      case 'login': return <>
        {lineFields(<>{field('Username or email', draft.usernames[0] ?? '', (value) => update({ usernames: [value] }), 'text')} {secret('Password', draft.password, (password) => update({ password }))}</>)}
        {showGenerator && <PasswordGenerator onGenerate={(password) => update({ password })} />}
        <div className="-mt-2"><Button size="sm" icon={WandSparkles} onClick={() => setShowGenerator((value) => !value)}>{showGenerator ? 'Hide generator' : 'Generate password'}</Button></div>
        <AreaField label="URLs (one per line; prefix [exact] or [hostname] to change matching)" value={formatSecretUrls(draft.urls)} onChange={(value) => update({ urls: parseSecretUrls(value) })} rows={3} placeholder="https://example.com" />
        <div className="grid gap-4 sm:grid-cols-3">{secret('Authenticator seed or URI', draft.totpSecret, (value) => { try { if (value.startsWith('otpauth://')) { const parsed = parseOtpAuthUri(value); update({ totpSecret: parsed.secret, totpAlgorithm: parsed.algorithm, totpDigits: parsed.digits, totpPeriod: parsed.period }); return; } } catch { /* Keep a seed being pasted while it is incomplete. */ } update({ totpSecret: value.trim() }); })}<Field label="TOTP algorithm"><select className="input" value={draft.totpAlgorithm} onChange={(event) => update({ totpAlgorithm: event.target.value as typeof draft.totpAlgorithm })}><option value="SHA1">SHA-1</option><option value="SHA256">SHA-256</option><option value="SHA512">SHA-512</option></select></Field><Field label="TOTP format"><select className="input" value={`${draft.totpDigits}:${draft.totpPeriod}`} onChange={(event) => { const [digits, period] = event.target.value.split(':').map(Number); update({ totpDigits: digits as 6 | 8, totpPeriod: period as 30 | 60 }); }}><option value="6:30">6 digits · 30 sec</option><option value="8:30">8 digits · 30 sec</option><option value="6:60">6 digits · 60 sec</option><option value="8:60">8 digits · 60 sec</option></select></Field></div>        <Field label="Authenticator QR image (or use your camera)">
          <div className="flex items-center gap-3">
            <Camera size={17} className="shrink-0 text-muted" />
            <input className="input min-w-0 flex-1 file:mr-3 file:rounded-full file:border-0 file:bg-primary-soft file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary" type="file" accept="image/*" capture="environment" disabled={scanningQr} onChange={(event) => { const image = event.target.files?.[0]; event.target.value = ''; void scanTotpQr(image); }} />
            {scanningQr && <Loader2 size={17} className="shrink-0 animate-spin text-primary" />}
          </div>
          <span className="mt-1 block text-xs text-muted">QR scanning uses your browser when supported. Otherwise, paste the authenticator URI above.</span>
        </Field>
        <AreaField label="Custom fields (prefix [hidden] or [boolean]; label=value)" value={formatSecretCustomFields(draft.customFields)} onChange={(value) => update({ customFields: parseSecretCustomFields(value) })} rows={3} />
      </>;
      case 'api_key': return <>
        {lineFields(<>{field('Service', draft.service, (service) => update({ service }))}<Field label="Environment"><select className="input" value={draft.environment} onChange={(event) => update({ environment: event.target.value as typeof draft.environment })}><option value="prod">Production</option><option value="staging">Staging</option><option value="dev">Development</option><option value="custom">Custom</option></select></Field></>)}
        {draft.environment === 'custom' && field('Custom environment', draft.customEnvironment, (customEnvironment) => update({ customEnvironment }))}
        <SecretInput label="Key/value pairs (one label=value per line)" value={pairText(draft.pairs)} onChange={(value) => update({ pairs: parsePairs(value) })} multiline />
        {field('Scopes (comma-separated)', draft.scopes.join(', '), (value) => update({ scopes: value.split(',').map((item) => item.trim()).filter(Boolean) }))}
        {lineFields(<>{field('Created date', draft.createdOn, (createdOn) => update({ createdOn }), 'date')}{field('Rotated date', draft.rotatedOn, (rotatedOn) => update({ rotatedOn }), 'date')}{field('Expiry date', draft.expiresOn, (expiresOn) => update({ expiresOn }), 'date')}{field('Documentation URL', draft.docsUrl, (docsUrl) => update({ docsUrl }), 'url', 'url')}</>)}
      </>;
      case 'ssh_key': return <>
        <SecretInput label="Private key" value={draft.privateKey} onChange={(privateKey) => update({ privateKey })} multiline rows={7} />
        <AreaField label="Public key" value={draft.publicKey} onChange={(publicKey) => update({ publicKey })} rows={3} />
        <div className="flex flex-wrap items-end gap-3">{field('SHA-256 fingerprint', draft.fingerprint, (fingerprint) => update({ fingerprint }))}<Button size="sm" icon={RefreshCw} disabled={!draft.publicKey} onClick={async () => { try { update({ fingerprint: await computeSshFingerprint(draft.publicKey) }); } catch (cause) { setError((cause as Error).message); } }}>Compute fingerprint</Button></div>
        {lineFields(<>{secret('Passphrase', draft.passphrase, (passphrase) => update({ passphrase }))}<LinesField label="Hosts (one per line)" values={draft.hosts} onChange={(hosts) => update({ hosts })} placeholder="user@example-host" /></>)}
      </>;
      case 'secure_note': return <AreaField label="Note body (Markdown; raw HTML is displayed as text)" value={draft.body} onChange={(body) => update({ body })} rows={12} />;
      case 'payment_card': return <>
        {lineFields(<>{field('Cardholder', draft.cardholder, (cardholder) => update({ cardholder }))}{secret('Card number', draft.number, (number) => update({ number }), false)}</>)}
        <div className="grid gap-4 sm:grid-cols-3">{field('Expiry month', draft.expiryMonth, (expiryMonth) => update({ expiryMonth }), 'text', 'numeric')}{field('Expiry year', draft.expiryYear, (expiryYear) => update({ expiryYear }), 'text', 'numeric')}{secret('CVV', draft.cvv, (cvv) => update({ cvv }))}</div>
        <AreaField label="Billing note" value={draft.billingNote} onChange={(billingNote) => update({ billingNote })} rows={3} />
      </>;
      case 'identity': return <>
        {lineFields(<>{field('Legal name', draft.legalName, (legalName) => update({ legalName }))}{field('Email', draft.email, (email) => update({ email }), 'email', 'email')}{field('Phone', draft.phone, (phone) => update({ phone }))}<SecretInput label="ID numbers (label=value per line)" value={pairText(draft.idNumbers)} onChange={(value) => update({ idNumbers: parsePairs(value) })} multiline /></>)}
        <AreaField label="Address" value={draft.address} onChange={(address) => update({ address })} rows={4} />
      </>;
      case 'wifi': return <>
        {lineFields(<>{field('Network name (SSID)', draft.ssid, (ssid) => update({ ssid }))}<Field label="Security"><select className="input" value={draft.security} onChange={(event) => update({ security: event.target.value as typeof draft.security })}><option value="WPA">WPA / WPA2 / WPA3</option><option value="WEP">WEP</option><option value="none">Open network</option><option value="other">Other</option></select></Field></>)}
        {draft.security === 'other' && field('Security type', draft.customSecurity, (customSecurity) => update({ customSecurity }))}
        {secret('Network password', draft.password, (password) => update({ password }))}
      </>;
      case 'recovery_codes': return <>
        {field('Service', draft.service, (service) => update({ service }))}
        <SecretInput label="Codes (one per line; prefix [x] for already used)" value={draft.codes.map((code) => `${code.used ? '[x] ' : ''}${code.value}`).join('\n')} onChange={(value) => update({ codes: value.split(/\r?\n/).map((line) => ({ used: /^\s*\[x\]\s*/i.test(line), value: line.replace(/^\s*\[x\]\s*/i, '').trim() })).filter((code) => code.value) })} multiline rows={8} />
      </>;
    }
  })();

  return <Sheet open={open} onClose={onClose} size="lg" title={record ? 'Edit secure entry' : 'New secure entry'} description="Encrypted in this browser before it is sent to Moments." footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" icon={busy ? Loader2 : Check} disabled={busy} onClick={() => void persist(record, draft)}>{busy ? 'Saving securely…' : 'Save entry'}</Button></>}>
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      {conflict && <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4"><div className="flex gap-3"><AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600" /><div className="min-w-0"><p className="font-semibold text-fg">Changed on another device</p><p className="mt-1 text-sm text-muted">Choose which encrypted version to keep. The other device’s entry is “{conflict.entry.name}”.</p><div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="primary" onClick={() => void keepMine()}>Keep mine</Button><Button size="sm" onClick={keepTheirs}>Keep theirs</Button></div></div></div></div>}
      {error && <p role="alert" className="rounded-xl bg-danger/10 px-3 py-2.5 text-[13px] text-danger">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Entry name" value={draft.name} onChange={(name) => update({ name })} />
        <Field label="Entry type"><select className="input" disabled={Boolean(record)} value={draft.type} onChange={(event) => setDraft({ ...createEmptySecret(event.target.value as SecretKind), name: draft.name, folder: draft.folder, tags: draft.tags, favorite: draft.favorite, notes: draft.notes })}>{typeOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <TextField label="Folder" value={draft.folder} onChange={(folder) => update({ folder })} />
        <TextField label="Tags (comma-separated)" value={draft.tags.join(', ')} onChange={(value) => update({ tags: value.split(',').map((tag) => tag.trim()).filter(Boolean) })} />
      </div>
      <label className="flex items-center gap-2 text-[13px] font-medium text-muted"><input type="checkbox" checked={draft.favorite} onChange={(event) => update({ favorite: event.target.checked })} className="accent-primary" />Add to favourites</label>
      <div className="space-y-4 border-t border-line pt-4">{body}</div>
      <AreaField label="Notes" value={draft.notes} onChange={(notes) => update({ notes })} rows={3} />
    </form>
  </Sheet>;
}