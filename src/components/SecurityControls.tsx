import { useEffect, useRef, useState } from 'react';
import { CircleAlert, Clock3, Copy, KeyRound, Loader2, LogIn, RefreshCw, ShieldCheck, Smartphone } from './ui/icons';
import { Link } from 'react-router-dom';
import type { SecureVaultAutoLock } from '../types';
import { get, post } from '../services/api';
import { stepUpWithAuthKey } from '../services/stepUp';
import { copySecureValue } from '../services/secureVault';
import { derivePasswordKeys } from '../services/vault';
import { generateRecoveryCodes, generateTotpSeed, hashRecoveryCode } from '../services/totp';
import { usePreferences } from '../stores/preferences';
import { useSession } from '../stores/session';
import { useUi } from '../stores/ui';
import { cn } from '../utils/format';
import { QrCode } from './sharing/QrCode';
import { Button } from './ui/Button';
import { Field } from './ui/Dialogs';
import { Sheet } from './ui/Sheet';
import { Select, type SelectOption } from './ui/Select';

interface SecurityInfo { twoFactorEnabled: boolean; twoFactorEnabledAt: number | null; recoveryCodesRemaining: number }
interface SecurityEvent { type: string; createdAt: number; device: string | null }

const AUTO_LOCK_OPTIONS: SelectOption<SecureVaultAutoLock>[] = [
  { value: '1', label: 'After 1 minute' },
  { value: '5', label: 'After 5 minutes' },
  { value: '15', label: 'After 15 minutes' },
  { value: '60', label: 'After 60 minutes' },
  { value: 'leave', label: 'When I leave this tab' },
];
const EVENT_LABELS: Record<string, string> = {
  sign_in: 'Signed in', sign_in_failed: 'Failed sign-in', two_factor_failed: 'Incorrect two-factor code',
  two_factor_enabled: 'Two-factor sign-in enabled', two_factor_disabled: 'Two-factor sign-in disabled',
  password_changed: 'Password changed', secure_key_created: 'Secure Vault created', secure_vault_export: 'Secure Vault export',
  step_up_granted: 'Password confirmed for a sensitive action', step_up_failed: 'Wrong password when confirming an action', step_up_used: 'Sensitive action confirmed',
  secure_share_created: 'Secure share created', cloud_account_connected: 'Cloud account connected', cloud_account_disconnected: 'Cloud account disconnected',
};

function AutoLockControl() {
  const value = usePreferences((state) => state.preferences.security.secureVaultAutoLock);
  const setAutoLock = usePreferences((state) => state.setSecureVaultAutoLock);
  return (
    <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
      <span className="flex min-w-0 items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-primary-soft text-primary"><Clock3 size={18} /></span>
        <span><span className="block text-[14.5px] font-semibold text-fg">Secure Vault auto-lock</span><span className="block text-[13px] text-muted">The Vault key stays in memory only while unlocked.</span></span>
      </span>
      <div className="w-full sm:w-[220px]">
        <Select<SecureVaultAutoLock>
          label="Secure Vault auto-lock time"
          value={value}
          options={AUTO_LOCK_OPTIONS}
          onChange={setAutoLock}
        />
      </div>
    </div>
  );
}

function TwoFactorSetupSheet({ open, onClose, onEnabled }: { open: boolean; onClose: () => void; onEnabled: () => void }) {
  const account = useSession((state) => state.account);
  const toast = useUi((state) => state.toast);
  const [step, setStep] = useState<'password' | 'verify' | 'recovery'>('password');
  const [password, setPassword] = useState('');
  const [authKey, setAuthKey] = useState('');
  const [seed, setSeed] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const [codeHashes, setCodeHashes] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const passwordForm = useRef<HTMLFormElement>(null);
  const codeForm = useRef<HTMLFormElement>(null);

  const reset = () => { setStep('password'); setPassword(''); setAuthKey(''); setSeed(''); setCodes([]); setCodeHashes([]); setCode(''); setSaved(false); setError(''); };
  const close = () => { if (step === 'recovery' && !saved) return; reset(); onClose(); };
  const prepare = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!account) return;
    setBusy(true); setError('');
    try {
      const params = await post<{ kdfSalt: string; kdfIterations: number }>('/auth/prelogin', { username: account.username });
      const derived = await derivePasswordKeys(password, params.kdfSalt, params.kdfIterations);
      await post('/me/verify-password', { authKey: derived.authKey });
      const nextSeed = generateTotpSeed();
      const nextCodes = generateRecoveryCodes();
      const hashes = await Promise.all(nextCodes.map((recoveryCode) => hashRecoveryCode(account.id, recoveryCode)));
      setAuthKey(derived.authKey); setSeed(nextSeed); setCodes(nextCodes); setCodeHashes(hashes); setPassword(''); setStep('verify');
    } catch (cause) { setError((cause as Error).message || 'Could not verify your password. Try again.'); }
    finally { setBusy(false); }
  };
  const enable = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await post('/me/totp/enable', { authKey, seed, code: code.trim(), recoveryCodeHashes: codeHashes });
      setCode(''); setAuthKey(''); setSeed(''); setCodeHashes([]); setStep('recovery'); onEnabled();
    } catch (cause) { setError((cause as Error).message || 'Two-factor sign-in could not be enabled.'); }
    finally { setBusy(false); }
  };
  const copyCodes = async () => {
    try { await copySecureValue(codes.join('\n')); toast('Recovery codes copied. Clipboard clearing is best effort.'); }
    catch { toast('Could not copy recovery codes. Select and copy them manually.'); }
  };

  return (
    <Sheet open={open} onClose={close} title={step === 'password' ? 'Set up two-factor sign-in' : step === 'verify' ? 'Confirm your authenticator' : 'Save your recovery codes'}
      description={step === 'recovery' ? 'Each code works once if you lose access to your authenticator.' : 'Use an authenticator app to add a second step when you sign in.'} size="md"
      footer={step === 'recovery' ? <Button variant="primary" size="lg" className="w-full" disabled={!saved} onClick={close}>Done</Button> : step === 'password' ? <>
        <Button size="lg" className="w-full sm:w-auto" onClick={close}>Cancel</Button><Button variant="primary" size="lg" className="w-full sm:w-auto" disabled={busy || !password} onClick={() => passwordForm.current?.requestSubmit()}>{busy ? <><Loader2 size={17} className="animate-spin" /> Preparing</> : 'Continue'}</Button>
      </> : <>
        <Button size="lg" className="w-full sm:w-auto" onClick={() => { setStep('password'); setAuthKey(''); setSeed(''); setCodes([]); setCodeHashes([]); setCode(''); }}>Back</Button><Button variant="primary" size="lg" className="w-full sm:w-auto" disabled={busy || !/^\d{6}$/.test(code.trim())} onClick={() => codeForm.current?.requestSubmit()}>{busy ? <><Loader2 size={17} className="animate-spin" /> Enabling</> : 'Enable two-factor sign-in'}</Button>
      </>}>
      {step === 'password' && <form ref={passwordForm} onSubmit={(event) => void prepare(event)} className="flex flex-col gap-4">
        <Field label="Moments password"><input data-autofocus className="input" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></Field>
        {error && <p role="alert" className="text-[13px] font-medium text-danger">{error}</p>}
        <p className="text-[12.5px] leading-relaxed text-muted">Your password is verified over this session. The authenticator seed is sealed before it is stored.</p>
      </form>}
      {step === 'verify' && <form ref={codeForm} onSubmit={(event) => void enable(event)} className="flex flex-col items-center gap-4">
        <QrCode value={`otpauth://totp/${encodeURIComponent(`Moments:${account?.username ?? ''}`)}?secret=${seed}&issuer=Moments&algorithm=SHA1&digits=6&period=30`} size={160} />
        <p className="text-center text-[13px] text-muted">Scan with your authenticator app, or enter this setup key manually.</p>
        <code className="max-w-full select-all break-all rounded-xl bg-surface-2 px-3 py-2 text-center font-mono text-[13px] text-fg">{seed}</code>
        <Field label="6-digit authenticator code"><input data-autofocus className="input text-center font-mono text-[17px] tracking-[0.14em]" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" required /></Field>
        {error && <p role="alert" className="text-[13px] font-medium text-danger">{error}</p>}
      </form>}
      {step === 'recovery' && <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-2 rounded-2xl bg-surface-2 p-3 sm:grid-cols-3">{codes.map((recoveryCode) => <code key={recoveryCode} className="rounded-lg bg-surface px-2 py-2 text-center font-mono text-[12px] text-fg">{recoveryCode}</code>)}</div>
        <Button icon={Copy} onClick={() => void copyCodes()} className="self-start">Copy recovery codes</Button>
        <label className="flex cursor-pointer items-start gap-2.5 text-[13px] leading-relaxed text-muted"><input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={saved} onChange={(event) => setSaved(event.target.checked)} /><span>I saved these codes somewhere safe. They will not be shown again.</span></label>
      </div>}
    </Sheet>
  );
}

function TwoFactorDisableSheet({ open, onClose, onDisabled }: { open: boolean; onClose: () => void; onDisabled: () => void }) {
  const account = useSession((state) => state.account);
  const [password, setPassword] = useState(''); const [code, setCode] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const close = () => { setPassword(''); setCode(''); setError(''); onClose(); };
  const disable = async (event: React.FormEvent) => {
    event.preventDefault(); if (!account) return; setBusy(true); setError('');
    try {
      const params = await post<{ kdfSalt: string; kdfIterations: number }>('/auth/prelogin', { username: account.username });
      const { authKey } = await derivePasswordKeys(password, params.kdfSalt, params.kdfIterations);
      // The same password and code also count as the step-up this action needs.
      await stepUpWithAuthKey(authKey, code.trim());
      await post('/me/totp/disable', { authKey, code: code.trim() }); onDisabled(); close();
    } catch (cause) { setError((cause as Error).message || 'Two-factor sign-in could not be disabled.'); }
    finally { setBusy(false); }
  };
  return <Sheet open={open} onClose={close} title="Turn off two-factor sign-in" description="Confirm with your Moments password and a current authenticator code. Your recovery codes will be deleted." size="sm"
    footer={<><Button size="lg" className="w-full sm:w-auto" onClick={close}>Cancel</Button><Button variant="danger" size="lg" className="w-full sm:w-auto" disabled={busy || !password || code.length !== 6} onClick={() => form.current?.requestSubmit()}>{busy ? <><Loader2 size={17} className="animate-spin" /> Checking</> : 'Turn off'}</Button></>}>
    <form ref={form} onSubmit={(event) => void disable(event)} className="flex flex-col gap-4">
      <Field label="Moments password"><input data-autofocus className="input" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></Field>
      <Field label="6-digit authenticator code"><input className="input text-center font-mono tracking-[0.14em]" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" required /></Field>
      {error && <p role="alert" className="text-[13px] font-medium text-danger">{error}</p>}
    </form>
  </Sheet>;
}

export function SecurityControls() {
  const account = useSession((state) => state.account); const toast = useUi((state) => state.toast);
  const [security, setSecurity] = useState<SecurityInfo | null>(null); const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [setupOpen, setSetupOpen] = useState(false); const [disableOpen, setDisableOpen] = useState(false); const [loading, setLoading] = useState(true);
  const refresh = () => {
    if (!account) return;
    setLoading(true);
    void Promise.all([get<SecurityInfo>('/me/security'), get<{ events: SecurityEvent[] }>('/me/security/events')])
      .then(([info, activity]) => { setSecurity(info); setEvents(activity.events); })
      .catch((error) => toast((error as Error).message || 'Could not load security settings.'))
      .finally(() => setLoading(false));
  };
  useEffect(() => { refresh(); /* account identity is the request scope */ /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [account?.id]);
  const twoFactorOn = security?.twoFactorEnabled ?? false;
  return <>
    <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
      <span className="flex min-w-0 items-center gap-3"><span className="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-primary-soft text-primary"><Smartphone size={18} /></span><span><span className="block text-[14.5px] font-semibold text-fg">Two-factor sign-in</span><span className="block text-[13px] text-muted">{loading ? 'Checking account security…' : twoFactorOn ? `${security?.recoveryCodesRemaining ?? 0} recovery codes remaining` : 'Add an authenticator app and recovery codes'}</span></span></span>
      <Button className="shrink-0" disabled={loading || !security} onClick={() => twoFactorOn ? setDisableOpen(true) : setSetupOpen(true)}>{loading ? 'Loading' : twoFactorOn ? 'Turn off' : 'Set up'}</Button>
    </div>
    <AutoLockControl />
    <Link to="/vault" className="flex items-center gap-3.5 px-4 py-3.5 transition-colors hover:bg-fg/[0.03]"><span className="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-primary-soft text-primary"><KeyRound size={18} /></span><span className="min-w-0 flex-1"><span className="block text-[14.5px] font-semibold text-fg">Secure Vault</span><span className="block text-[13px] text-muted">Passwords, confidential documents and health checks</span></span><ShieldCheck size={18} className="text-subtle" aria-hidden /></Link>
    <section className="px-4 py-4" aria-label="Security activity">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="glass glass-active size-10 !shrink-0 !gap-0 !rounded-[14px]">
            <ShieldCheck size={18} strokeWidth={2} aria-hidden />
          </span>
          <div className="min-w-0">
            <h3 className="text-[14.5px] font-semibold text-fg">Recent security activity</h3>
            <p className="mt-0.5 text-[13px] text-muted">Sign-ins and important account changes.</p>
          </div>
        </div>
        <Button variant="glass" size="sm" icon={RefreshCw} disabled={loading} onClick={refresh} aria-label="Refresh security activity">
          {loading ? 'Refreshing' : 'Refresh'}
        </Button>
      </div>
      {loading && !events.length ? (
        <div className="glass-surface flex items-center gap-3 rounded-[20px] px-4 py-5 text-[13px] text-muted" role="status">
          <Loader2 size={17} className="animate-spin text-primary" aria-hidden /> Loading security activity
        </div>
      ) : events.length ? (
        <div className="glass-surface max-h-[19rem] overflow-y-auto rounded-[20px] p-2">
          <ul className="flex flex-col gap-1">
            {events.map((event, index) => {
              const failed = event.type === 'sign_in_failed' || event.type === 'two_factor_failed';
              const Icon = failed ? CircleAlert : event.type === 'sign_in' ? LogIn : ShieldCheck;
              const tone = failed ? 'bg-danger/10 text-danger' : event.type === 'sign_in' ? 'bg-[#159a66]/10 text-[#128054] dark:text-[#5de0a3]' : 'bg-primary-soft text-primary';
              const createdAt = new Date(event.createdAt);
              return (
                <li key={`${event.type}-${event.createdAt}-${index}`} className="flex min-w-0 items-center gap-3 rounded-[15px] border border-transparent px-3 py-3 transition-colors hover:border-line hover:bg-fg/[0.035]">
                  <span className={cn('glass size-10 !shrink-0 !gap-0 !rounded-[14px]', tone)}>
                    <Icon size={17} strokeWidth={2} aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-semibold text-fg">{EVENT_LABELS[event.type] ?? 'Account security event'}</span>
                    <span className="mt-0.5 block truncate text-[12px] text-muted" title={event.device ?? undefined}>{event.device || 'Device not reported'}</span>
                  </div>
                  <time className="shrink-0 text-right text-[11.5px] font-medium text-muted" dateTime={createdAt.toISOString()} title={createdAt.toLocaleString()}>
                    {createdAt.toLocaleString()}
                  </time>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <div className="glass-surface flex items-center gap-3 rounded-[20px] px-4 py-4">
          <span className="glass size-10 !shrink-0 !gap-0 !rounded-[14px] bg-primary-soft text-primary"><ShieldCheck size={18} aria-hidden /></span>
          <div><p className="text-[13px] font-semibold text-fg">No recent activity</p><p className="mt-0.5 text-[12px] text-muted">Sign-ins and account changes will appear here.</p></div>
        </div>
      )}
    </section>
    <TwoFactorSetupSheet open={setupOpen} onClose={() => setSetupOpen(false)} onEnabled={refresh} />
    <TwoFactorDisableSheet open={disableOpen} onClose={() => setDisableOpen(false)} onDisabled={refresh} />
  </>;
}
