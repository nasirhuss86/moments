import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Copy, Droplet, ExternalLink, Fingerprint, Globe, KeyRound, LayoutGrid, Loader2, Lock, LogOut, Monitor, Moon, RefreshCw, Search, ShieldCheck, Sun, UserRound as User } from '../../../src/components/ui/icons';
import { Segmented } from '../../../src/components/ui/Primitives';
import { isDark, onThemeChange, setThemePref, themePref } from '../shared/theme';
import { generatePassword } from '../../../src/services/secrets';
import { Logo } from '../../../src/components/ui/Logo';
import { CipherBackground } from '../../../src/components/ui/CipherBackground';
import type { EntrySummary, ExtensionState, PendingAuthenticator, PopupRequest } from '../shared/protocol';
import { IconBtn, Switch, Tile, send } from './rpc';
import { defaultDeviceName } from '../shared/device';
import { availableUpdate, downloadPage } from '../shared/update';
import { AddAuthenticator, Codes } from './Codes';
import { Saves } from './Saves';
import { GlassSettings } from './GlassSettings';
import { Health } from './Health';

const API_BASE: string = import.meta.env.VITE_EXT_API_BASE;

type Body<T> = T extends unknown ? Omit<T, 'v'> : never;


export function App() {
  const [state, setState] = useState<ExtensionState | null>(null);
  const [entries, setEntries] = useState<EntrySummary[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [glassOpen, setGlassOpen] = useState(false);
  // Website sign-in: undefined while checking, null when there is none.
  const [web, setWeb] = useState<{ username: string } | null | undefined>(undefined);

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
  // Signed out: pick the sign-in up from the Moments website if there is one.
  useEffect(() => {
    if (state?.status !== 'signedOut') return;
    void send({ type: 'auth.web' }).then((r) => {
      if (r.state) setState(r.state);
      setWeb(r.ok ? r.web ?? null : null);
    });
  }, [state?.status]);
  const connect = () => run({ type: 'auth.connect' });
  useEffect(() => {
    if (state?.status !== 'unlocked') { setEntries([]); return; }
    void send({ type: 'entries.list' }).then((r) => { if (r.ok && r.entries) setEntries(r.entries); else if (!r.ok) setError(r.error); });
  }, [state?.status]);

  return (
    <div className="relative isolate flex min-h-[520px] flex-col">
      <CipherBackground fixed className="-z-10" />
      <header className="flex h-16 items-center gap-2 px-4 pt-1">
        <Logo />
        <div className="ml-auto flex items-center gap-1.5">
          <ThemeToggle />
          <IconBtn label="Glass settings" onClick={() => setGlassOpen((o) => !o)}><Droplet size={16} /></IconBtn>
          {state?.status === 'unlocked' && (
            <>
              <IconBtn label="Lock" onClick={() => void run({ type: 'vault.lock' })}><Lock size={17} /></IconBtn>
              <IconBtn danger label="Sign out of this browser" onClick={() => void run({ type: 'auth.signOut' })}><LogOut size={17} /></IconBtn>
            </>
          )}
        </div>
      </header>
      <main className="flex flex-1 flex-col px-4 pb-4">
        <UpdateBanner />
        {glassOpen ? <GlassSettings onClose={() => setGlassOpen(false)} />
          : !state ? <Centered><Loader2 className="animate-spin text-muted" /></Centered>
          : state.status === 'signedOut' ? (web === undefined ? <Centered><Loader2 className="animate-spin text-muted" aria-label="Looking for your Moments sign-in" /></Centered>
            : <SignIn busy={busy} error={error} web={web} onContinue={() => void connect()} onSubmit={(username, password, deviceName) => void run({ type: 'auth.signIn', username, password, deviceName })} />)
          : state.status === 'twoFactor' ? <Code busy={busy} error={error} onSubmit={(code) => void run({ type: 'auth.twoFactor', code })} onCancel={() => void run({ type: 'auth.signOut' })} />
          : state.status === 'locked' ? <Unlock username={state.username} connected={state.fromWeb === true} busy={busy} error={error} onSubmit={(password) => run({ type: 'vault.unlock', password })} onSignOut={() => void run({ type: 'auth.signOut' })} />
          : <Unlocked state={state} entries={entries} error={error} />}
      </main>
    </div>
  );
}

/** Copies installed from the website's zip don't update themselves: say when a newer one is out. */
function UpdateBanner() {
  const [latest, setLatest] = useState<string | null>(null);
  useEffect(() => { void availableUpdate().then(setLatest); }, []);
  if (!latest) return null;
  return (
    <a href={downloadPage()} target="_blank" rel="noreferrer" className="pane mb-3 flex items-center gap-3 px-3.5 py-2.5 text-[12.5px] leading-snug">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary"><RefreshCw size={15} /></span>
      <span className="min-w-0 flex-1">
        <b className="block text-[13px] text-fg">Update available: v{latest}</b>
        <span className="text-muted">You have v{chrome.runtime.getManifest().version}. Get the new version</span>
      </span>
      <ExternalLink size={14} className="shrink-0 text-primary" />
    </a>
  );
}

/** Theme: the same sun/moon toggle as the website header. */
const useTheme = () => useSyncExternalStore(onThemeChange, () => `${themePref()}:${isDark()}`);

function ThemeToggle() {
  useTheme();
  return (
    <Segmented
      label="Theme"
      iconOnly
      value={isDark() ? 'dark' : 'light'}
      onChange={(v) => void setThemePref(v)}
      options={[{ value: 'light', label: 'Light mode', icon: Sun }, { value: 'dark', label: 'Dark mode', icon: Moon }]}
    />
  );
}

function MatchSystemSetting() {
  useTheme();
  const system = themePref() === 'system';
  return (
    <SettingRow icon={<Monitor size={17} />} title="Match system theme" hint={system ? 'Follows your computer’s light or dark mode.' : `Always ${themePref()}. Turn on to follow your computer.`}>
      <Switch checked={system} label="Match system theme" onChange={() => void setThemePref(system ? (isDark() ? 'dark' : 'light') : 'system')} />
    </SettingRow>
  );
}

const TABS = [['passwords', 'Passwords'], ['codes', '2FA'], ['saves', 'Saves'], ['health', 'Health']] as const;

/** Unlocked view: Passwords and 2FA codes, plus confirming an authenticator scanned from the right-click menu. */
function Unlocked({ state, entries, error }: { state: Extract<ExtensionState, { status: 'unlocked' }>; entries: EntrySummary[]; error: string }) {
  const [tab, setTab] = useState<'passwords' | 'codes' | 'saves' | 'health'>(location.hash === '#authenticator' ? 'codes' : 'passwords');
  const [pending, setPending] = useState<PendingAuthenticator | null>(null);
  useEffect(() => { void send({ type: 'totp.pending' }).then((r) => { if (r.ok && r.pending) { setPending(r.pending); setTab('codes'); } }); }, []);
  if (pending) return <AddAuthenticator pending={pending} onDone={() => { setPending(null); setTab('codes'); }} />;
  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="glass relative grid w-full !gap-0 p-1" role="tablist" style={{ gridTemplateColumns: `repeat(${TABS.length}, minmax(0, 1fr))` }}>
        <span aria-hidden className="absolute inset-y-1 left-1 rounded-full bg-surface shadow-[0_1px_3px_rgb(30_26_80/0.12),0_0_0_0.5px_rgb(30_26_80/0.05)] transition-transform duration-300 ease-out-soft dark:bg-white/[0.14] dark:shadow-none" style={{ width: `calc((100% - 8px) / ${TABS.length})`, transform: `translateX(${TABS.findIndex(([t]) => t === tab) * 100}%)` }} />
        {TABS.map(([t, label]) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`relative z-[1] h-8 rounded-full text-[12.5px] font-semibold transition-colors ${tab === t ? 'text-primary dark:text-fg' : 'text-muted hover:text-fg'}`}>{label}</button>
        ))}
      </div>
      {tab === 'passwords' ? <Entries state={state} entries={entries} error={error} /> : tab === 'codes' ? <Codes onPending={setPending} /> : tab === 'saves' ? <Saves /> : <Health />}
    </div>
  );
}

/** Where "Open it" goes: the first Moments website origin built into the extension. */
const WEB_HOME = `${String(import.meta.env.VITE_EXT_WEB_ORIGINS || import.meta.env.VITE_EXT_API_BASE).split(',')[0]}/`;

const Centered = ({ children }: { children: React.ReactNode }) => <div className="flex flex-1 items-center justify-center">{children}</div>;
const ErrorText = ({ error }: { error: string }) => (error ? <p role="alert" className="text-[13px] font-medium text-danger">{error}</p> : null);

function Primary({ busy, children, disabled }: { busy: boolean; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="submit" disabled={busy || disabled} className="glass glass-primary h-11 w-full text-[14.5px] font-semibold">
      {busy && <Loader2 size={17} className="animate-spin" />}{children}
    </button>
  );
}

function SignIn({ busy, error, web, onContinue, onSubmit }: { busy: boolean; error: string; web: { username: string } | null; onContinue: () => void; onSubmit: (u: string, p: string, d: string) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [deviceName, setDeviceName] = useState(defaultDeviceName);
  const [manual, setManual] = useState(!web);
  if (web && !manual) {
    return (
      <div className="pane mt-2 flex flex-col gap-3 p-5">
        <Tile size="xl" className="mx-auto"><User size={26} /></Tile>
        <h1 className="text-center text-[18px] font-bold text-fg">Continue as @{web.username}?</h1>
        <p className="text-center text-[13px] text-muted">You’re signed in on the Moments website in this browser. Use that account here, no sign-in needed.</p>
        <ErrorText error={error} />
        <button type="button" disabled={busy} onClick={onContinue} className="glass glass-primary h-11 w-full text-[14.5px] font-semibold">
          {busy && <Loader2 size={17} className="animate-spin" />}Continue as @{web.username}
        </button>
        <button type="button" className="text-[13px] font-medium text-muted hover:text-fg" onClick={() => setManual(true)}>Use a different account</button>
      </div>
    );
  }
  return (
    <form className="pane mt-2 flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); onSubmit(username.trim(), password, deviceName.trim()); setPassword(''); }}>
      <Tile size="lg"><KeyRound size={22} /></Tile>
      <h1 className="text-[18px] font-bold text-fg">Sign in to Moments</h1>
      <p className="text-[13px] text-muted">Your password never leaves this browser. Keys are derived here, like on the website.</p>
      {!web && <p className="text-[12.5px] text-muted">Already signed in on the Moments website? <button type="button" className="font-semibold text-primary hover:underline" onClick={() => { void chrome.tabs.create({ url: WEB_HOME }); window.close(); }}>Open it</button> and the extension connects by itself.</p>}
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
    <form className="pane mt-2 flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); onSubmit(code); }}>
      <Tile size="lg"><ShieldCheck size={22} /></Tile>
      <h1 className="text-[18px] font-bold text-fg">Two-factor code</h1>
      <p className="text-[13px] text-muted">Enter the code from your authenticator app, or a recovery code.</p>
      <input className="input tracking-[0.2em]" autoFocus autoComplete="one-time-code" aria-label="Code" value={code} onChange={(e) => setCode(e.target.value)} />
      <ErrorText error={error} />
      <Primary busy={busy} disabled={code.trim().length < 6}>Continue</Primary>
      <button type="button" className="text-[13px] font-medium text-muted hover:text-fg" onClick={onCancel}>Cancel</button>
    </form>
  );
}

function Unlock({ username, connected, busy, error, onSubmit, onSignOut }: { username: string; connected: boolean; busy: boolean; error: string; onSubmit: (p: string) => Promise<boolean>; onSignOut: () => void }) {
  const [password, setPassword] = useState('');
  const bio = useBiometric();
  // Just connected from the website: offer fingerprint by default, so this is the only password prompt.
  const [setupNext, setSetupNext] = useState(connected);
  const submit = async () => {
    const value = password;
    setPassword('');
    // Unlocked with the password and asked for fingerprint next time: run setup now (it needs the keys).
    if ((await onSubmit(value)) && setupNext && bio.available && bio.enrolled === false) openBiometricWindow('setup');
  };
  return (
    <form className="pane mt-2 flex flex-col gap-3 p-5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Tile size="xl" className="mx-auto"><Lock size={26} /></Tile>
      <h1 className="text-center text-[18px] font-bold text-fg">Locked</h1>
      <p className="text-center text-[13px] text-muted">{connected
        ? <>Connected from the Moments website as <b className="text-fg">@{username}</b>. Enter your password once to open your encrypted vault here.</>
        : <>Signed in as <b className="text-fg">@{username}</b>. Enter your password to unlock.</>}</p>
      <input className="input" type="password" autoFocus autoComplete="current-password" aria-label="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <ErrorText error={error} />
      <Primary busy={busy} disabled={!password}>Unlock</Primary>
      {bio.available && bio.enrolled && (
        <button type="button" className="glass h-11 w-full text-[13.5px] font-semibold" onClick={() => openBiometricWindow('unlock')}>
          <Fingerprint size={17} className="text-primary" /> Unlock with fingerprint or face
        </button>
      )}
      {bio.available && bio.enrolled === false && (
        <div className="flex items-center gap-3 rounded-[16px] bg-fg/[0.04] px-3 py-2.5 text-left">
          <Fingerprint size={18} className="shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-semibold text-fg">Use fingerprint or face next time</span>
            <span className="block text-[11.5px] leading-snug text-muted">Unlock with your password once, then confirm with Windows Hello or Touch ID.</span>
          </span>
          <Switch checked={setupNext} label="Use fingerprint or face next time" onChange={() => setSetupNext((v) => !v)} />
        </div>
      )}
      {bio.available === false && (
        <p className="flex items-center justify-center gap-1.5 text-center text-[11.5px] text-subtle"><Fingerprint size={13} aria-hidden />Fingerprint unlock needs Windows Hello or Touch ID on this computer.</p>
      )}
      <button type="button" className="text-[13px] font-medium text-muted hover:text-fg" onClick={onSignOut}>Sign out of this browser</button>
    </form>
  );
}

/** Opens the small fingerprint/face window (the system dialog would close this popup). */
const openBiometricWindow = (mode: 'setup' | 'unlock') => {
  void chrome.windows.create({ url: chrome.runtime.getURL(`unlock.html?mode=${mode}`), type: 'popup', width: 400, height: 460, focused: true });
  window.close();
};

/** Platform authenticator present (Windows Hello / Touch ID)? null while checking. PRF support itself is checked at setup. */
function usePlatformAuthenticator() {
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    void (typeof PublicKeyCredential !== 'undefined' ? PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable() : Promise.resolve(false)).then(setAvailable, () => setAvailable(false));
  }, []);
  return available;
}

/** Whether fingerprint/face unlock can be used (`available`) and is set up for this browser (`enrolled`); null while checking. */
function useBiometric() {
  const available = usePlatformAuthenticator();
  const [enrolled, setEnrolled] = useState<boolean | null>(null);
  useEffect(() => { void send({ type: 'prf.status' }).then((r) => setEnrolled(Boolean(r.ok && r.prf?.enrolled))); }, []);
  return { available, enrolled };
}

function BiometricSetting() {
  const available = usePlatformAuthenticator();
  const [enrolled, setEnrolled] = useState<boolean | null>(null);
  useEffect(() => { void send({ type: 'prf.status' }).then((r) => setEnrolled(Boolean(r.ok && r.prf?.enrolled))); }, []);
  if (!available || enrolled === null) return null;
  return (
    <SettingRow icon={<Fingerprint size={17} />} title="Fingerprint or face unlock" hint={enrolled ? 'On for this browser. Your password still works.' : 'Use Windows Hello or Touch ID instead of your password.'}>
      {enrolled
        ? <button type="button" className="glass glass-danger h-8 px-3.5 text-[12.5px] font-semibold" onClick={() => void send({ type: 'prf.remove' }).then(() => setEnrolled(false))}>Turn off</button>
        : <button type="button" className="glass h-8 px-3.5 text-[12.5px] font-semibold text-primary" onClick={() => openBiometricWindow('setup')}>Set up</button>}
    </SettingRow>
  );
}

function SettingRow({ icon, title, hint, children }: { icon: React.ReactNode; title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-2.5 py-2.5">
      <Tile>{icon}</Tile>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold text-fg">{title}</span>
        <span className="block text-[11.5px] leading-snug text-muted">{hint}</span>
      </span>
      <span className="shrink-0">{children}</span>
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
          <Tile size="xl" className="mx-auto"><ShieldCheck size={26} /></Tile>
          <p className="mt-3 text-[14px] font-semibold text-fg">Set up your Secure Vault first</p>
          <p className="mt-1 text-[13px] text-muted">Open the Vault on the Moments website once, then come back.</p>
          <a className="mt-3 inline-flex items-center gap-1 text-[13px] font-semibold text-primary" href={`${API_BASE}/vault`} target="_blank" rel="noreferrer">Open Moments <ExternalLink size={13} /></a>
        </div>
      </Centered>
    );
  }
  const Row = ({ e, onSite }: { e: EntrySummary; onSite?: boolean }) => (
    <li className="pane-row flex items-center gap-2.5 px-2 py-1.5">
      <Tile><KeyRound size={16} /></Tile>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium text-fg">{e.name || 'Untitled'}</span>
        <span className="block truncate text-[12px] text-muted">{e.maskedUsername || e.type.replace('_', ' ')}</span>
      </span>
      {e.type === 'login' && (
        <span className="flex shrink-0 items-center gap-0.5">
          {onSite && <button type="button" className="glass glass-primary mr-0.5 h-8 px-3.5 text-[12.5px] font-semibold" onClick={() => void fill(e.id)}>Fill</button>}
          <IconBtn label={`Copy username for ${e.name}`} onClick={() => void copyField(e.id, 'username')}><User size={15} /></IconBtn>
          <IconBtn label={`Copy password for ${e.name}`} onClick={() => void copyField(e.id, 'password')}><Copy size={15} /></IconBtn>
        </span>
      )}
    </li>
  );
  return (
    <div className="flex flex-1 flex-col gap-3">
      {site && (
        <section className="pane p-1.5">
          <h2 className="flex items-center gap-1.5 px-2.5 pb-1 pt-1.5 text-[11.5px] font-semibold text-muted"><Globe size={13} aria-hidden /> On {site}</h2>
          {matches.length
            ? <ul>{matches.map((e) => <Row key={e.id} e={e} onSite />)}</ul>
            : <p className="px-2.5 pb-2 text-[12.5px] leading-snug text-muted">No saved login for this site yet. Sign in normally and Moments offers to save it.</p>}
        </section>
      )}
      <label className="pane flex h-11 items-center gap-2.5 !rounded-full px-4 focus-within:ring-2 focus-within:ring-primary/30">
        <Search size={17} className="text-muted" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your vault" aria-label="Search your vault" className="min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-muted" />
      </label>
      <ErrorText error={error} />
      <ul className="pane max-h-[220px] flex-1 overflow-y-auto p-1.5">
        {shown.length === 0 && (
          <li className="flex flex-col items-center gap-2 px-3 py-5 text-center">
            <Tile><LayoutGrid size={16} /></Tile>
            <span className="text-[13px] font-semibold text-fg">{entries.length ? 'No matches' : 'Your vault is empty'}</span>
            {!entries.length && <span className="text-[12px] text-muted">Logins you save while signing in show up here.</span>}
          </li>
        )}
        {shown.map((e) => <Row key={e.id} e={e} />)}
      </ul>
      <div className="pane flex items-center gap-2.5 py-2 pl-2 pr-1.5">
        <Tile><RefreshCw size={16} /></Tile>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold text-fg">Password generator</span>
          <span className={`block truncate text-[12px] ${generated ? 'font-mono text-fg' : 'text-muted'}`}>{generated || '20 random characters'}</span>
        </span>
        {generated && <IconBtn label="Copy generated password" onClick={() => void copy(generated, 'Password')}><Copy size={15} /></IconBtn>}
        <button type="button" aria-label="Generate a password" className="glass glass-primary h-8 px-3.5 text-[12.5px] font-semibold" onClick={generate}>{generated ? 'New' : 'Generate'}</button>
      </div>
      <div className="pane divide-y divide-fg/[0.06] p-1">
        <MatchSystemSetting />
        <BiometricSetting />
        {allSites !== null && (
          <SettingRow icon={<Globe size={17} />} title="Show Moments on every site" hint="Adds the Moments icon to login fields and offers to save new logins. Without it, use Fill or Ctrl+Shift+L.">
            <Switch checked={allSites} label="Show Moments on every site" onChange={() => void toggleAllSites()} />
          </SettingRow>
        )}
      </div>
      {note && <p role="status" className="pane px-3 py-2 text-center text-[12px] font-medium text-primary">{note}</p>}
      <p className="text-center text-[11.5px] text-subtle">Locks after {state.autoLockMinutes} min without use · <a className="font-semibold text-primary" href={API_BASE} target="_blank" rel="noreferrer">Open Moments</a></p>
    </div>
  );
}
