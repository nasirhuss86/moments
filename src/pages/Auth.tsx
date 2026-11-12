import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AtSign, Check, Eye, EyeOff, Loader2, Lock, ShieldCheck, X } from '../components/ui/icons';
import { useSession } from '../stores/session';
import { Logo } from '../components/ui/Logo';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Dialogs';
import { get } from '../services/api';

function strength(pw: string) {
  let s = 0;
  if (pw.length >= 10) s++;
  if (pw.length >= 14) s++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  return Math.min(4, s);
}
const STRENGTH = ['Too weak', 'Weak', 'Okay', 'Good', 'Strong'];

export default function Auth({ mode }: { mode: 'login' | 'signup' }) {
  const status = useSession((s) => s.status);
  const login = useSession((s) => s.login);
  const verifyLogin = useSession((s) => s.verifyLogin);
  const signup = useSession((s) => s.signup);
  const navigate = useNavigate();
  const location = useLocation();
  const next = new URLSearchParams(location.search).get('next') || '/dashboard';
  const [username, setUsername] = useState('');
  const [availability, setAvailability] = useState<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [twoFactorChallenge, setTwoFactorChallenge] = useState<string | null>(null);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const pendingEncKey = useRef<CryptoKey | null>(null);

  const isSignup = mode === 'signup';
  const clean = username.trim().toLowerCase();

  // Live availability while choosing a username.
  useEffect(() => {
    if (!isSignup || !clean) return;
    const controller = new AbortController();
    const t = window.setTimeout(() => {
      get<{ valid: boolean; available: boolean }>(`/auth/username?u=${encodeURIComponent(clean)}`, controller.signal)
        .then((r) => setAvailability(!r.valid ? 'invalid' : r.available ? 'available' : 'taken'))
        .catch(() => { if (!controller.signal.aborted) setAvailability('idle'); });
    }, 350);
    return () => { window.clearTimeout(t); controller.abort(); };
  }, [clean, isSignup]);

  if (status === 'ready') return <Navigate to={next} replace />;

  const score = strength(password);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (isSignup) {
      if (availability === 'invalid') return setError('Usernames are 3–24 characters: letters, numbers, dots or underscores.');
      if (availability === 'taken') return setError('That username is taken.');
      if (password.length < 10) return setError('Use at least 10 characters for your password.');
      if (password !== confirm) return setError('Passwords don’t match.');
      if (!ack) return setError('Please confirm you’ve saved your password.');
    }
    setBusy(true);
    try {
      if (twoFactorChallenge) {
        if (!pendingEncKey.current) throw new Error('Your sign-in expired. Start again.');
        await verifyLogin(twoFactorChallenge, pendingEncKey.current, twoFactorCode.trim());
        pendingEncKey.current = null;
        navigate(next, { replace: true });
      } else if (isSignup) {
        await signup(clean, password);
        navigate(next, { replace: true });
      } else {
        const result = await login(clean, password);
        if (result) {
          pendingEncKey.current = result.encKey;
          setTwoFactorChallenge(result.challengeToken);
          setTwoFactorCode('');
          setPassword('');
        } else {
          navigate(next, { replace: true });
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const query = location.search;
  return (
    <div className="flex min-h-dvh items-center justify-center bg-sidebar px-4 py-10">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(60%_50%_at_80%_0%,rgb(130_117_255/0.22),transparent),radial-gradient(50%_40%_at_0%_100%,rgb(255_160_210/0.18),transparent)]" />
      <div className="sheet-surface anim-pop-in relative w-full max-w-[420px] rounded-[30px] p-7 sm:p-9">
        <Logo stacked center />
        <h1 className="mt-7 text-center text-[26px] font-extrabold tracking-[-0.03em] text-fg">{isSignup ? 'Create your account' : 'Welcome back'}</h1>
        <p className="mt-1.5 text-center text-[14px] text-muted">
          {isSignup ? 'Your photos are encrypted on your device. Only you hold the key.' : twoFactorChallenge ? 'Enter a code from your authenticator app or use a recovery code.' : 'Sign in to unlock your encrypted library.'}
        </p>

        <form onSubmit={(e) => void submit(e)} className="mt-7 flex flex-col gap-4">
          {!twoFactorChallenge ? <>
          <Field label="Username">
            <div className="relative">
              <AtSign size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle" aria-hidden />
              <input
                className="input pl-9 pr-10"
                value={username}
                onChange={(e) => {
                  const value = e.target.value.replace(/\s/g, '');
                  setUsername(value);
                  setAvailability(value ? 'checking' : 'idle');
                }}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                maxLength={24}
                aria-describedby={isSignup ? 'username-hint' : undefined}
              />
              {isSignup && availability !== 'idle' && (
                <span className="absolute right-3.5 top-1/2 -translate-y-1/2" aria-hidden>
                  {availability === 'checking' ? (
                    <Loader2 size={16} className="animate-spin text-subtle" />
                  ) : availability === 'available' ? (
                    <Check size={17} strokeWidth={2.6} className="text-[#22a06b]" />
                  ) : (
                    <X size={17} strokeWidth={2.6} className="text-danger" />
                  )}
                </span>
              )}
            </div>
          </Field>
          {isSignup && (
            <p id="username-hint" className={`-mt-2 text-[12.5px] ${availability === 'taken' || availability === 'invalid' ? 'text-danger' : 'text-muted'}`} aria-live="polite">
              {availability === 'taken'
                ? 'That username is taken.'
                : availability === 'invalid'
                  ? '3–24 characters: letters, numbers, dots or underscores.'
                  : availability === 'available'
                    ? `@${clean} is available.`
                    : 'Pick something unique. You’ll use it to sign in.'}
            </p>
          )}
          <Field label="Password">
            <div className="relative">
              <input
                className="input pr-12"
                type={show ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={isSignup ? 'new-password' : 'current-password'}
                required
              />
              <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} className="ghost absolute right-1.5 top-1/2 size-9 -translate-y-1/2 text-muted">
                {show ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </Field>
          {isSignup && password && (
            <div className="-mt-2 flex items-center gap-2" aria-live="polite">
              <div className="flex flex-1 gap-1">
                {[0, 1, 2, 3].map((i) => (
                  <span key={i} className={`h-1 flex-1 rounded-full ${i < score ? (score >= 3 ? 'bg-[#22a06b]' : 'bg-[#f5a623]') : 'bg-surface-3'}`} />
                ))}
              </div>
              <span className="text-[12px] font-semibold text-muted">{STRENGTH[score]}</span>
            </div>
          )}
          {isSignup && (
            <>
              <Field label="Confirm password">
                <input className="input" type={show ? 'text' : 'password'} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
              </Field>
              <label className="flex cursor-pointer gap-3 rounded-2xl bg-[#fff6e5] p-3.5 text-[13px] leading-snug text-[#7a4b00] dark:bg-[#f5b83d]/10 dark:text-[#f8cf7a]">
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[#4938f5]" />
                <span>
                  <b>We can’t reset your password.</b> It’s the only key to your encrypted photos. I’ve saved it somewhere safe.
                </span>
              </label>
            </>
          )}
          </> : <>
            <Field label="Authenticator or recovery code">
              <input
                className="input text-center font-mono text-[17px] tracking-[0.12em]"
                value={twoFactorCode}
                onChange={(e) => setTwoFactorCode(e.target.value)}
                autoComplete="one-time-code"
                autoCapitalize="characters"
                autoFocus
                maxLength={32}
                required
              />
            </Field>
            <button
              type="button"
              className="self-start text-[13px] font-semibold text-primary hover:underline"
              onClick={() => {
                setTwoFactorChallenge(null);
                setTwoFactorCode('');
                setError(null);
                pendingEncKey.current = null;
              }}
            >
              Back to password sign-in
            </button>
          </>}

          {error && (
            <p role="alert" className="text-[13.5px] font-medium text-danger">
              {error}
            </p>
          )}

          <Button type="submit" variant="primary" size="lg" disabled={busy || (Boolean(twoFactorChallenge) && !twoFactorCode.trim())} className="mt-1 w-full">
            {busy ? (
              <>
                <Loader2 size={18} className="animate-spin" /> {isSignup ? 'Creating your keys…' : 'Unlocking…'}
              </>
            ) : twoFactorChallenge ? (
              'Verify code'
            ) : isSignup ? (
              'Create account'
            ) : (
              'Sign in'
            )}
          </Button>
        </form>

        <p className="mt-6 text-center text-[14px] text-muted">
          {isSignup ? 'Already have an account? ' : 'New to Moments? '}
          <Link to={`${isSignup ? '/login' : '/signup'}${query}`} className="font-semibold text-primary hover:underline">
            {isSignup ? 'Sign in' : 'Create an account'}
          </Link>
        </p>
        <p className="mt-6 flex items-center justify-center gap-1.5 whitespace-nowrap text-[12px] text-subtle">
          {isSignup ? <ShieldCheck size={13} className="shrink-0" /> : <Lock size={13} className="shrink-0" />} End-to-end encrypted on your device
        </p>
      </div>
    </div>
  );
}
