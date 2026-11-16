import { useEffect, useMemo, useState } from 'react';
import { Copy, Loader2, QrCode } from '../../../src/components/ui/icons';
import { generateTotpCode, parseOtpAuthUri } from '../../../src/services/secrets';
import type { CodeRow, PendingAuthenticator, Settings } from '../shared/protocol';
import { IconBtn, send } from './rpc';

function Ring({ remaining, period }: { remaining: number; period: number }) {
  const r = 9;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 24 24" className="size-6 shrink-0 -rotate-90" aria-label={`${remaining} seconds left`}>
      <circle cx="12" cy="12" r={r} fill="none" stroke="currentColor" strokeOpacity=".15" strokeWidth="3" />
      <circle cx="12" cy="12" r={r} fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray={c} strokeDashoffset={c * (1 - remaining / period)} className={remaining <= 5 ? 'text-danger' : 'text-primary'} />
    </svg>
  );
}

/** Live 2FA codes, adding an authenticator (scan or paste), and the two authenticator settings. */
export function Codes({ onPending }: { onPending: (p: PendingAuthenticator) => void }) {
  const [rows, setRows] = useState<CodeRow[] | null>(null);
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [settings, setSettings] = useState<Settings | null>(null);
  const [uri, setUri] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const load = async () => {
    const r = await send({ type: 'totp.codes' });
    if (!r.ok) { setNote(r.error); return; }
    setLocked(Boolean(r.codesLocked));
    if (!r.codesLocked) setRows(r.codes ?? []);
  };
  useEffect(() => {
    void load();
    void send({ type: 'settings.get' }).then((r) => { if (r.ok && r.settings) setSettings(r.settings); });
  }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  // Fresh codes when a 30-second period rolls over.
  const slot = Math.floor(now / 30_000);
  useEffect(() => { if (rows?.length) void load(); }, [slot]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (msg: Parameters<typeof send>[0]) => {
    setBusy(true); setNote('');
    try {
      const r = await send(msg);
      if (!r.ok) setNote(r.error);
      return r;
    } finally { setBusy(false); }
  };
  const update = async (patch: Partial<Settings>) => {
    const r = await send({ type: 'settings.set', ...patch });
    if (r.ok && r.settings) { setSettings(r.settings); void load(); }
  };
  const copy = async (code: string) => {
    await navigator.clipboard.writeText(code);
    await send({ type: 'clipboard.clearLater' });
    setNote('Code copied. The clipboard is cleared in 30 seconds.');
  };

  if (locked) {
    return (
      <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); const r = await run({ type: 'totp.unlock', password }); setPassword(''); if (r.ok) { setLocked(false); setRows(r.codes ?? []); } }}>
        <p className="text-[13px] text-muted">Your codes need your password (you turned this on). They stay visible for 2 minutes.</p>
        <input className="input" type="password" autoFocus aria-label="Password for codes" value={password} onChange={(e) => setPassword(e.target.value)} />
        {note && <p role="alert" className="text-[12.5px] text-danger">{note}</p>}
        <button type="submit" disabled={busy || !password} className="h-10 rounded-full bg-primary text-[14px] font-semibold text-white disabled:opacity-60">Show codes</button>
      </form>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <ul className="max-h-[230px] divide-y divide-line overflow-y-auto rounded-2xl border border-line" aria-label="2FA codes">
        {rows === null && <li className="px-3 py-5 text-center"><Loader2 size={16} className="mx-auto animate-spin text-muted" /></li>}
        {rows?.length === 0 && <li className="px-3 py-5 text-center text-[13px] text-muted">No 2FA codes yet. Scan a setup QR code below.</li>}
        {rows?.map((r) => {
          const remaining = r.period - (Math.floor(now / 1000) % r.period);
          const pretty = r.code.length === 6 ? `${r.code.slice(0, 3)} ${r.code.slice(3)}` : `${r.code.slice(0, 4)} ${r.code.slice(4)}`;
          return (
            <li key={r.id} className="flex items-center gap-2.5 px-3 py-2">
              <Ring remaining={remaining} period={r.period} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] text-muted">{r.name}</span>
                <span className="block font-mono text-[18px] font-semibold tracking-[0.08em] text-fg" data-code={r.code}>{pretty}</span>
              </span>
              <IconBtn label={`Copy code for ${r.name}`} onClick={() => void copy(r.code)}><Copy size={15} /></IconBtn>
            </li>
          );
        })}
      </ul>
      <button type="button" disabled={busy} className="flex h-10 items-center justify-center gap-2 rounded-full border border-line text-[13.5px] font-semibold text-fg hover:bg-fg/[0.05]" onClick={async () => { const r = await run({ type: 'totp.scan' }); if (r.ok && r.pending) onPending(r.pending); }}>
        <QrCode size={16} /> Scan QR code on this page
      </button>
      <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); const r = await run({ type: 'totp.paste', uri: uri.trim() }); if (r.ok && r.pending) { setUri(''); onPending(r.pending); } }}>
        <input className="input h-9 min-w-0 flex-1 text-[12.5px]" placeholder="…or paste an otpauth:// link" aria-label="Authenticator setup link" value={uri} onChange={(e) => setUri(e.target.value)} />
        <button type="submit" disabled={busy || !uri.trim().startsWith('otpauth://')} className="h-9 rounded-full px-3 text-[13px] font-semibold text-primary disabled:opacity-40">Add</button>
      </form>
      {note && <p role="status" className="text-center text-[12px] font-medium text-primary">{note}</p>}
      {settings && (
        <div className="flex flex-col gap-2 text-[12.5px] text-muted">
          <label className="flex items-start gap-2.5"><input type="checkbox" className="mt-0.5 size-4 accent-[var(--primary)]" checked={settings.autoCopyCode} onChange={(e) => void update({ autoCopyCode: e.target.checked })} /><span>Copy the 2FA code after filling a password</span></label>
          <label className="flex items-start gap-2.5"><input type="checkbox" className="mt-0.5 size-4 accent-[var(--primary)]" checked={settings.codesNeedPassword} onChange={(e) => void update({ codesNeedPassword: e.target.checked })} /><span><b className="font-semibold text-fg">Require my password before showing codes</b><br />Keeping codes beside passwords means one unlock reveals both. This adds a separate password check.</span></label>
        </div>
      )}
    </div>
  );
}

/** Confirms a scanned or pasted authenticator: shows its live code, then attaches it to a login or creates one. */
export function AddAuthenticator({ pending, onDone }: { pending: PendingAuthenticator; onDone: () => void }) {
  const parsed = useMemo(() => { try { return parseOtpAuthUri(pending.uri); } catch { return null; } }, [pending.uri]);
  const [code, setCode] = useState('');
  const [target, setTarget] = useState<string>(pending.candidates[0]?.id ?? 'new');
  const [name, setName] = useState(pending.issuer || pending.site || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!parsed) return;
    const tick = () => void generateTotpCode(parsed.secret, parsed).then(setCode, () => setCode(''));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [parsed]);
  const save = async () => {
    setBusy(true); setError('');
    const r = await send({ type: 'totp.save', entryId: target === 'new' ? null : target, name });
    setBusy(false);
    if (r.ok) onDone(); else setError(r.error);
  };
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-[17px] font-bold text-fg">Add 2FA code</h1>
      <div className="rounded-2xl border border-line p-3">
        <p className="text-[13px] font-semibold text-fg">{pending.issuer || 'Authenticator'}</p>
        <p className="truncate text-[12.5px] text-muted">{pending.account || 'No account name'}</p>
        <p className="mt-1 font-mono text-[22px] font-semibold tracking-[0.1em] text-fg" aria-label="Current code" data-code={code}>{code || '······'}</p>
        <p className="text-[11.5px] text-subtle">Check this code works on the site before you finish its setup.</p>
      </div>
      <fieldset className="flex flex-col gap-1.5 text-[13px] text-fg">
        <legend className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-subtle">Save to</legend>
        {pending.candidates.map((c) => (
          <label key={c.id} className="flex items-center gap-2"><input type="radio" name="target" className="accent-[var(--primary)]" checked={target === c.id} onChange={() => setTarget(c.id)} /><span className="truncate">{c.name} <span className="text-muted">{c.maskedUsername}</span>{c.hasTotp && <span className="text-danger"> · replaces its code</span>}</span></label>
        ))}
        <label className="flex items-center gap-2"><input type="radio" name="target" className="accent-[var(--primary)]" checked={target === 'new'} onChange={() => setTarget('new')} />A new login{pending.site ? ` for ${pending.site}` : ''}</label>
        {target === 'new' && <input className="input mt-1 h-9 text-[13px]" aria-label="Name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />}
      </fieldset>
      {error && <p role="alert" className="text-[12.5px] text-danger">{error}</p>}
      <div className="flex gap-2">
        <button type="button" className="h-10 flex-1 rounded-full border border-line text-[13.5px] font-semibold text-fg" onClick={onDone}>Cancel</button>
        <button type="button" disabled={busy || !parsed} className="h-10 flex-1 rounded-full bg-primary text-[13.5px] font-semibold text-white disabled:opacity-60" onClick={() => void save()}>Save</button>
      </div>
    </div>
  );
}
