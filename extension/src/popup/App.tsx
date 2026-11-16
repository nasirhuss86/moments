import { useEffect, useMemo, useState } from 'react';
import { Copy, ExternalLink, Fingerprint, KeyRound, Loader2, Lock, LogOut, RefreshCw, Search, ShieldCheck, UserRound as User } from '../../../src/components/ui/icons';
import { generatePassword } from '../../../src/services/secrets';
import { Logo } from '../../../src/components/ui/Logo';
import type { EntrySummary, ExtensionState, PendingAuthenticator, PopupRequest } from '../shared/protocol';
import { IconBtn, send } from './rpc';
import { AddAuthenticator, Codes } from './Codes';
import { Saves } from './Saves';
import { Health } from './Health';

const API_BASE: string = import.meta.env.VITE_EXT_API_BASE;

type Body<T> = T extends unknown ? Omit<T, 'v'> : never;

function defaultDeviceName() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : 'Chrome';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'this computer';
  return `${browser} on ${os}`;
}

export function App() {
  const [state, setState] = useState<ExtensionState | null>(null);
  const [entries, setEntries] = useState<EntrySummary[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (msg: Body<PopupRequest>) => {
    setBusy(true); setError('');
    try {
      const r = await send(msg);
      if (r.state) setState(r.state);
      if (!r.ok) setError(r.error);
      return r.ok;
    } finally { setBusy(false); }
  };

  useEffect(() => { void run({ type: 'state.get' }); }, []);
  useEffect(() => {
    if (state?.status !== 'unlocked') { setEntries([]); return; }
    void send({ type: 'entries.list' }).then((r) => { if (r.ok && r.entries) setEntries(r.entries); else if (!r.ok) setError(r.error); });
  }, [state?.status]);

  return (
    <div className="flex min-h-[480px] flex-col">
      <header className="flex h-14 items-center gap-2 border-b border-line px-4">
        <Logo />
        {state?.status === 'unlocked' && (
          <div className="ml-auto flex items-center gap-1">
            <IconBtn label="Lock" onClick={() => void run({ type: 'vault.lock' })}><Lock size={17} /></IconBtn>
            <IconBtn label="Sign out of this browser" onClick={() => void run({ type: 'auth.signOut' })}><LogOut size={17} /></IconBtn>
          </div>
        )}
      </header>
      <main className="flex flex-1 flex-col p-4">
        {!state ? <Centered><Loader2 className="animate-spin text-muted" /></Centered>
          : state.status === 'signedOut' ? <SignIn busy={busy} error={error} onSubmit={(username, password, deviceName) => void run({ type: 'auth.signIn', username, password, deviceName })} />
          : state.status === 'twoFactor' ? <Code busy={busy} error={error} onSubmit={(code) => void run({ type: 'auth.twoFactor', code })} onCancel={() => void run({ type: 'auth.signOut' })} />
          : state.status === 'locked' ? <Unlock username={state.username} busy={busy} error={error} onSubmit={(password) => void run({ type: 'vault.unlock', password })} onSignOut={() => void run({ type: 'auth.signOut' })} />
          : <Unlocked state={state} entries={entries} error={error} />}
      </main>
    </div>
  );
}

/** Unlocked view: Passwords and 2FA codes, plus confirming an authenticator scanned from the right-click menu. */
function Unlocked({ state, entries, error }: { state: Extract<ExtensionState, { status: 'unlocked' }>; entries: EntrySummary[]; error: string }) {
  const [tab, setTab] = useState<'passwords' | 'codes' | 'saves' | 'health'>(location.hash === '#authenticator' ? 'codes' : 'passwords');
  const [pending, setPending] = useState<PendingAuthenticator | null>(null);
  useEffect(() => { void send({ type: 'totp.pending' }).then((r) => { if (r.ok && r.pending) { setPending(r.pending); setTab('codes'); } }); }, []);
  if (pending) return <AddAuthenticator pending={pending} onDone={() => { setPending(null); setTab('codes'); }} />;
  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex gap-1 rounded-2xl bg-fg/[0.05] p-1" role="tablist">
        {(['passwords', 'codes', 'saves', 'health'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`h-8 flex-1 rounded-xl text-[12.5px] font-semibold ${tab === t ? 'bg-surface text-fg shadow-sm' : 'text-muted'}`}>{t === 'passwords' ? 'Passwords' : t === 'codes' ? '2FA' : t === 'saves' ? 'Saves' : 'Health'}</button>
        ))}
      </div>
      {tab === 'passwords' ? <Entries state={state} entries={entries} error={error} /> : tab === 'codes' ? <Codes onPending={setPending} /> : tab === 'saves' ? <Saves /> : <Health />}
    </div>
  );
}

const Centered = ({ children }: { children: React.ReactNode }) => <div className="flex flex-1 items-center justify-center">{children}</div>;
const ErrorText = ({ error }: { error: string }) => (error ? <p role="alert" className="text-[13px] font-medium text-danger">{error}</p> : null);

function Primary({ busy, children, disabled }: { busy: boolean; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="submit" disabled={busy || disabled} className="btn-primary flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary text-[14.5px] font-semibold text-white disabled:opacity-60">
      {busy && <Loader2 size={17} className="animate-spin" />}{children}
    </button>
  );
}

function SignIn({ busy, error, onSubmit }: { busy: boolean; error: string; onSubmit: (u: string, p: string, d: string) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [deviceName, setDeviceName] = useState(defaultDeviceName);
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); onSubmit(username.trim(), password, deviceName.trim()); setPassword(''); }}>
      <h1 className="text-[18px] font-bold text-fg">Sign in to Moments</h1>
      <p className="text-[13px] text-muted">Your password never leaves this browser. Keys are derived here, like on the website.</p>
      <input className="input" autoFocus autoComplete="username" placeholder="Username" aria-label="Username" value={username} onChange={(e) => setUsername(e.target.value)} />
      <input className="input" type="password" autoComplete="current-password" placeholder="Password" aria-label="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <label className="text-[12.5px] text-muted">This browser’s name (shown in Settings → Devices)
        <input className="input mt-1" value={deviceName} maxLength={60} onChange={(e) => setDeviceName(e.target.value)} />
      </label>
      <ErrorText error={error} />
      <Primary busy={busy} disabled={!username || !password}>Sign in</Primary>
    </form>
  );
}

function Code({ busy, error, onSubmit, onCancel }: { busy: boolean; error: string; onSubmit: (code: string) => void; onCancel: () => void }) {
  const [code, setCode] = useState('');
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); onSubmit(code); }}>
      <h1 className="text-[18px] font-bold text-fg">Two-factor code</h1>
      <p className="text-[13px] text-muted">Enter the code from your authenticator app, or a recovery code.</p>
      <input className="input tracking-[0.2em]" autoFocus autoComplete="one-time-code" aria-label="Code" value={code} onChange={(e) => setCode(e.target.value)} />
      <ErrorText error={error} />
      <Primary busy={busy} disabled={code.trim().length < 6}>Continue</Primary>
      <button type="button" className="text-[13px] font-medium text-muted hover:text-fg" onClick={onCancel}>Cancel</button>
    </form>
  );
}

function Unlock({ username, busy, error, onSubmit, onSignOut }: { username: string; busy: boolean; error: string; onSubmit: (p: string) => void; onSignOut: () => void }) {
  const [password, setPassword] = useState('');
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); onSubmit(password); setPassword(''); }}>
      <span className="mx-auto mt-4 flex size-14 items-center justify-center rounded-[20px] bg-primary-soft text-primary"><Lock size={24} /></span>
      <h1 className="text-center text-[18px] font-bold text-fg">Locked</h1>
      <p className="text-center text-[13px] text-muted">Signed in as <b className="text-fg">@{username}</b>. Enter your password to unlock.</p>
      <input className="input" type="password" autoFocus autoComplete="current-password" aria-label="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <ErrorText error={error} />
      <Primary busy={busy} disabled={!password}>Unlock</Primary>
      <BiometricUnlockButton />
      <button type="button" className="text-[13px] font-medium text-muted hover:text-fg" onClick={onSignOut}>Sign out of this browser</button>
    </form>
  );
}

/** Opens the small fingerprint/face window (the system dialog would close this popup). */
const openBiometricWindow = (mode: 'setup' | 'unlock') => {
  void chrome.windows.create({ url: chrome.runtime.getURL(`unlock.html?mode=${mode}`), type: 'popup', width: 400, height: 460, focused: true });
  window.close();
};

/** Platform authenticator present (Windows Hello / Touch ID)? PRF support itself is checked at setup. */
function usePlatformAuthenticator() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    void (typeof PublicKeyCredential !== 'undefined' ? PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable() : Promise.resolve(false)).then(setAvailable, () => setAvailable(false));
  }, []);
  return available;
}

function BiometricUnlockButton() {
  const available = usePlatformAuthenticator();
  const [enrolled, setEnrolled] = useState(false);
  useEffect(() => { void send({ type: 'prf.status' }).then((r) => setEnrolled(Boolean(r.ok && r.prf?.enrolled))); }, []);
  if (!available || !enrolled) return null;
  return (
    <button type="button" className="flex h-10 items-center justify-center gap-2 rounded-full border border-line text-[13.5px] font-semibold text-fg hover:bg-fg/[0.05]" onClick={() => openBiometricWindow('unlock')}>
      <Fingerprint size={16} /> Unlock with fingerprint or face
    </button>
  );
}

function BiometricSetting() {
  const available = usePlatformAuthenticator();
  const [enrolled, setEnrolled] = useState<boolean | null>(null);
  useEffect(() => { void send({ type: 'prf.status' }).then((r) => setEnrolled(Boolean(r.ok && r.prf?.enrolled))); }, []);
  if (!available || enrolled === null) return null;
  return (
    <div className="flex items-start gap-2.5 text-[12.5px] text-muted">
      <Fingerprint size={16} className="mt-0.5 shrink-0 text-primary" />
      <span className="min-w-0 flex-1"><b className="font-semibold text-fg">Fingerprint or face unlock</b><br />{enrolled ? 'On for this browser. Your password still works.' : 'Use Windows Hello or Touch ID instead of your password.'}</span>
      {enrolled
        ? <button type="button" className="shrink-0 font-semibold text-danger" onClick={() => void send({ type: 'prf.remove' }).then(() => setEnrolled(false))}>Turn off</button>
        : <button type="button" className="shrink-0 font-semibold text-primary" onClick={() => openBiometricWindow('setup')}>Set up</button>}
    </div>
  );
}

function Entries({ state, entries, error }: { state: Extract<ExtensionState, { status: 'unlocked' }>; entries: EntrySummary[]; error: string }) {
  const [q, setQ] = useState('');
  const [site, setSite] = useState('');
  const [matches, setMatches] = useState<EntrySummary[]>([]);
  const [note, setNote] = useState('');
  const [allSites, setAllSites] = useState<boolean | null>(null);
  const [generated, setGenerated] = useState('');

  useEffect(() => {
    void send({ type: 'tab.matches' }).then((r) => { if (r.ok) { setSite(r.site ?? ''); setMatches(r.matches ?? []); } });
    void chrome.permissions.contains({ origins: ['<all_urls>'] }).then(setAllSites);
  }, []);

  const shown = useMemo(() => {
    const query = q.trim().toLowerCase();
    return query ? entries.filter((e) => e.name.toLowerCase().includes(query) || e.maskedUsername.toLowerCase().includes(query)) : entries;
  }, [entries, q]);

  const flash = (text: string) => { setNote(text); setTimeout(() => setNote(''), 2200); };
  const copy = async (text: string, label: string) => {
    await navigator.clipboard.writeText(text);
    await send({ type: 'clipboard.clearLater' });
    flash(`${label} copied. The clipboard is cleared in 30 seconds.`);
  };
  const copyField = async (entryId: string, field: 'username' | 'password') => {
    const r = await send({ type: 'entry.reveal', entryId, field });
    if (r.ok && typeof r.value === 'string') await copy(r.value, field === 'username' ? 'Username' : 'Password');
    else if (!r.ok) flash(r.error);
  };
  const fill = async (entryId: string) => {
    const r = await send({ type: 'tab.fill', entryId });
    if (r.ok) window.close(); else flash(r.error);
  };
  const toggleAllSites = async () => {
    // Must run in the popup (a user gesture). Chrome shows its own permission prompt.
    const ok = allSites ? !(await chrome.permissions.remove({ origins: ['<all_urls>'] })) : await chrome.permissions.request({ origins: ['<all_urls>'] });
    setAllSites(ok);
    await send({ type: 'sites.sync' });
  };
  const generate = () => setGenerated(generatePassword({ length: 20, lowercase: true, uppercase: true, numbers: true, symbols: true }));

  if (!state.secureVault) {
    return (
      <Centered>
        <div className="text-center">
          <ShieldCheck size={28} className="mx-auto text-primary" />
          <p className="mt-3 text-[14px] font-semibold text-fg">Set up your Secure Vault first</p>
          <p className="mt-1 text-[13px] text-muted">Open the Vault on the Moments website once, then come back.</p>
          <a className="mt-3 inline-flex items-center gap-1 text-[13px] font-semibold text-primary" href={`${API_BASE}/vault`} target="_blank" rel="noreferrer">Open Moments <ExternalLink size={13} /></a>
        </div>
      </Centered>
    );
  }
  const Row = ({ e, onSite }: { e: EntrySummary; onSite?: boolean }) => (
    <li className="flex items-center gap-2.5 px-3 py-2">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-primary-soft text-primary"><KeyRound size={15} /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium text-fg">{e.name || 'Untitled'}</span>
        <span className="block truncate text-[12px] text-muted">{e.maskedUsername || e.type.replace('_', ' ')}</span>
      </span>
      {e.type === 'login' && (
        <span className="flex shrink-0 items-center gap-0.5">
          {onSite && <button type="button" className="h-7 rounded-full bg-primary px-2.5 text-[12px] font-semibold text-white" onClick={() => void fill(e.id)}>Fill</button>}
          <IconBtn label={`Copy username for ${e.name}`} onClick={() => void copyField(e.id, 'username')}><User size={15} /></IconBtn>
          <IconBtn label={`Copy password for ${e.name}`} onClick={() => void copyField(e.id, 'password')}><Copy size={15} /></IconBtn>
        </span>
      )}
    </li>
  );
  return (
    <div className="flex flex-1 flex-col gap-3">
      {site && (
        <section>
          <h2 className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-subtle">On {site}</h2>
          {matches.length
            ? <ul className="divide-y divide-line rounded-2xl border border-line">{matches.map((e) => <Row key={e.id} e={e} onSite />)}</ul>
            : <p className="rounded-2xl border border-dashed border-line px-3 py-2.5 text-[12.5px] text-muted">No saved login for this site. Sign in normally and Moments offers to save it.</p>}
        </section>
      )}
      <label className="search-field flex h-10 items-center gap-2 rounded-full px-3">
        <Search size={16} className="text-muted" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your vault" aria-label="Search your vault" className="min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-muted" />
      </label>
      <ErrorText error={error} />
      <ul className="max-h-[220px] flex-1 divide-y divide-line overflow-y-auto rounded-2xl border border-line">
        {shown.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-muted">{entries.length ? 'No matches' : 'Your vault is empty'}</li>}
        {shown.map((e) => <Row key={e.id} e={e} />)}
      </ul>
      <div className="rounded-2xl border border-line px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-fg">{generated || 'Strong password generator'}</span>
          {generated && <IconBtn label="Copy generated password" onClick={() => void copy(generated, 'Password')}><Copy size={15} /></IconBtn>}
          <IconBtn label="Generate a password" onClick={generate}><RefreshCw size={15} /></IconBtn>
        </div>
      </div>
      <BiometricSetting />
      {allSites !== null && (
        <label className="flex items-start gap-2.5 text-[12.5px] text-muted">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--primary)]" checked={allSites} onChange={() => void toggleAllSites()} />
          <span><b className="font-semibold text-fg">Show Moments on every site</b><br />Adds the Moments icon to login fields and offers to save new logins. Without it, use Fill here or Ctrl+Shift+L.</span>
        </label>
      )}
      {note && <p role="status" className="text-center text-[12px] font-medium text-primary">{note}</p>}
      <p className="text-center text-[11.5px] text-subtle">Locks after {state.autoLockMinutes} min without use · <a className="font-semibold text-primary" href={API_BASE} target="_blank" rel="noreferrer">Open Moments</a></p>
    </div>
  );
}
