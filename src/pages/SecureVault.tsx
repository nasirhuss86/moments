import { useEffect, useState } from 'react';
import { KeyRound, Loader2, LockKeyhole, ShieldCheck } from 'lucide-react';
import { get } from '../services/api';
import { unlockOrCreateSecureVault, useSecureVault } from '../services/secureVault';
import { useSession } from '../stores/session';
import { PageHeader } from '../components/layout/PageHeader';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Dialogs';
import { cn } from '../utils/format';

const TABS = ['Passwords', 'Documents', 'Health'] as const;
type Tab = (typeof TABS)[number];

export default function SecureVault() {
  const account = useSession((s) => s.account);
  const unlocked = useSecureVault((s) => s.unlocked);
  const lock = useSecureVault((s) => s.lock);
  const [active, setActive] = useState<Tab>('Passwords');
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const accountId = account?.id;

  useEffect(() => {
    if (!accountId) return;
    let activeRequest = true;
    void get<{ wrappedSecureKey: string | null }>('/me/secure-key')
      .then((r) => activeRequest && setHasKey(Boolean(r.wrappedSecureKey)))
      .catch(() => activeRequest && setHasKey(null));
    return () => {
      activeRequest = false;
    };
  }, [accountId]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!account || !password || busy) return;
    setBusy(true);
    setError('');
    try {
      await unlockOrCreateSecureVault(account.username, account.id, password);
      setHasKey(true);
      setPassword('');
    } catch (e) {
      setError((e as Error).message || 'The Secure Vault could not be unlocked.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        className="pt-4 lg:pt-3"
        title="Secure Vault"
        subtitle="Passwords and confidential documents stay encrypted with a separate key."
        actions={
          unlocked ? (
            <Button icon={LockKeyhole} onClick={lock}>Lock</Button>
          ) : (
            <span className="inline-flex h-9 items-center gap-2 rounded-full bg-surface-2 px-3 text-[13px] font-semibold text-muted">
              <LockKeyhole size={15} /> Locked
            </span>
          )
        }
      />

      {unlocked && (
        <div className="mt-6 flex w-full gap-1 rounded-2xl bg-surface-2 p-1 sm:w-fit">
          {TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              aria-pressed={active === tab}
              onClick={() => setActive(tab)}
              className={cn('min-w-0 flex-1 rounded-xl px-3 py-2.5 text-[13px] font-semibold transition-colors sm:flex-none sm:px-4', active === tab ? 'bg-surface text-fg shadow-sm' : 'text-muted hover:text-fg')}
            >
              {tab}
            </button>
          ))}
        </div>
      )}

      {!unlocked ? (
        <section className="mx-auto mt-10 max-w-lg rounded-[24px] border border-line bg-surface p-6 shadow-[0_18px_48px_-36px_rgb(0_0_0/0.3)] sm:p-8">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-primary-soft text-primary">
            <KeyRound size={22} />
          </span>
          <h2 className="mt-5 text-[20px] font-bold tracking-tight text-fg">{hasKey ? 'Unlock your Secure Vault' : 'Create your Secure Vault'}</h2>
          <p className="mt-2 text-[14px] leading-relaxed text-muted">
            {hasKey
              ? 'Enter your Moments password. Your secure key is unwrapped only in this browser and is never saved on this device.'
              : 'Enter your Moments password to create a separate encryption key. It will be available only while the vault is unlocked.'}
          </p>
          <form onSubmit={(event) => void submit(event)} className="mt-6 flex flex-col gap-4">
            <Field label="Moments password">
              <input
                className="input"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </Field>
            {error && <p role="alert" className="text-[13px] font-medium text-danger">{error}</p>}
            <Button type="submit" variant="primary" size="lg" disabled={busy || !password}>
              {busy ? <><Loader2 size={17} className="animate-spin" /> Unlocking securely…</> : hasKey ? 'Unlock vault' : 'Create and unlock'}
            </Button>
          </form>
        </section>
      ) : (
        <section className="mt-8 rounded-[24px] border border-line bg-surface p-6 sm:p-8">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-2xl bg-primary-soft text-primary"><ShieldCheck size={21} /></span>
            <div>
              <h2 className="text-[18px] font-bold text-fg">{active}</h2>
              <p className="text-[13px] text-muted">Secure Vault unlocked in memory for this session.</p>
            </div>
          </div>
          <p className="mt-6 rounded-2xl bg-surface-2 p-4 text-[14px] leading-relaxed text-muted">
            {active === 'Passwords'
              ? 'Your encrypted password manager is ready for setup.'
              : active === 'Documents'
                ? 'Confidential documents will be stored separately from your photo library.'
                : 'Password health checks will run locally in this browser.'}
          </p>
        </section>
      )}
    </div>
  );
}
