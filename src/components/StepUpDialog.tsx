import { useState } from 'react';
import { Loader2, ShieldCheck } from './ui/icons';
import { Sheet } from './ui/Sheet';
import { Button } from './ui/Button';
import { Field } from './ui/Dialogs';
import { useSession } from '../stores/session';
import { needsTotp, stepUpWithPassword, useStepUp } from '../services/stepUp';

/** "Confirm it's you": shown when the server asks for a step-up before a dangerous action. */
export function StepUpDialog() {
  const { open, needsCode, resolve } = useStepUp();
  const account = useSession((s) => s.account);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const finish = (ok: boolean) => {
    setPassword(''); setCode(''); setError('');
    useStepUp.setState({ needsCode: false });
    resolve?.(ok);
  };
  const cancel = () => finish(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!account || !password) return;
    setBusy(true); setError('');
    try {
      await stepUpWithPassword(account.username, password, needsCode ? code : undefined);
      finish(true);
    } catch (e) {
      if (needsTotp(e)) {
        if (needsCode) setError((e as Error).message);
        useStepUp.setState({ needsCode: true });
      } else setError((e as Error).message || 'Couldn’t confirm. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={cancel}
      size="sm"
      title="Confirm it’s you"
      description="Enter your password to continue. You won’t be asked again for 5 minutes."
      footer={
        <>
          <Button size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={cancel}>Cancel</Button>
          <Button type="submit" form="step-up-form" variant="primary" size="lg" icon={busy ? Loader2 : ShieldCheck} disabled={busy || !password || (needsCode && code.trim().length < 6)} className={busy ? 'w-full sm:h-10 sm:w-auto sm:text-sm [&_svg]:animate-spin' : 'w-full sm:h-10 sm:w-auto sm:text-sm'}>
            Confirm
          </Button>
        </>
      }
    >
      <form id="step-up-form" onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <input type="text" autoComplete="username" value={account?.username ?? ''} readOnly hidden />
        <Field label="Password">
          <input type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} className="input" />
        </Field>
        {needsCode && (
          <Field label="Authenticator code">
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="input tracking-[0.3em]" />
          </Field>
        )}
        {error && <p className="text-[13px] font-medium text-danger" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
