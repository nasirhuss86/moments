import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../popup/popup.css';
import { CheckCircle2, Fingerprint, Loader2 } from '../../../src/components/ui/icons';
import { Logo } from '../../../src/components/ui/Logo';
import { CipherBackground } from '../../../src/components/ui/CipherBackground';
import { b64u, fromB64u } from '../../../src/services/vault';
import type { PrfStatus } from '../shared/protocol';
import { Tile, send } from '../popup/rpc';
import { GlassFilter } from '../../../src/components/ui/GlassFilter';
import { initTheme } from '../shared/theme';
import { startLiquidGlass } from '../shared/liquidGlass';

/**
 * Fingerprint/face unlock window (Phase 7.5). Runs in its own small window because the system
 * dialog (Windows Hello, Touch ID) takes focus, which would close the toolbar popup mid-ceremony.
 * The passkey is bound to the extension and never registered with Moments: it unlocks keys, it
 * doesn't sign you in.
 */
initTheme();
startLiquidGlass();
document.documentElement.classList.add('window-page');
const mode = new URLSearchParams(location.search).get('mode') === 'setup' ? 'setup' : 'unlock';

const prfFirst = (cred: PublicKeyCredential) => {
  const out = (cred.getClientExtensionResults() as { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } }).prf;
  return { enabled: out?.enabled, first: out?.results?.first ? new Uint8Array(out.results.first) : null };
};

async function evaluate(credentialId: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>) {
  const assertion = (await navigator.credentials.get({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: 'public-key', id: credentialId }], userVerification: 'required', timeout: 60_000,
    extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
  } })) as PublicKeyCredential | null;
  const first = assertion ? prfFirst(assertion).first : null;
  if (!first || first.length < 32) throw new Error('This authenticator didn’t return a key. Use your password.');
  return first;
}

function App() {
  const [status, setStatus] = useState<PrfStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  useEffect(() => { void send({ type: 'prf.status' }).then((r) => { if (r.ok && r.prf) setStatus(r.prf); else if (!r.ok) setError(r.error); }); }, []);

  const finish = (text: string) => { setDone(text); setTimeout(() => window.close(), 900); };

  const setup = async () => {
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const cred = (await navigator.credentials.create({ publicKey: {
      rp: { name: 'Moments' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: status?.username ?? 'Moments', displayName: `Moments (${status?.username ?? 'this browser'})` },
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      timeout: 60_000,
      extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
    } })) as PublicKeyCredential | null;
    if (!cred) throw new Error('Setup was cancelled.');
    const prf = prfFirst(cred);
    if (prf.enabled === false) throw new Error('This device’s Windows Hello / Touch ID can’t protect keys this way (no PRF support). Keep using your password.');
    const credentialId = new Uint8Array(cred.rawId);
    // Some platforms return the PRF result at creation; others need one verification.
    const output = prf.first && prf.first.length >= 32 ? prf.first : await evaluate(credentialId, salt);
    const r = await send({ type: 'prf.enroll', credentialId: b64u(credentialId), salt: b64u(salt), output: b64u(output) });
    output.fill(0);
    if (!r.ok) throw new Error(r.error);
    finish('Fingerprint / face unlock is ready.');
  };

  const unlock = async () => {
    if (!status?.credentialId || !status.salt) throw new Error('Fingerprint unlock isn’t set up. Use your password.');
    const output = await evaluate(fromB64u(status.credentialId), fromB64u(status.salt));
    const r = await send({ type: 'prf.unlock', output: b64u(output) });
    output.fill(0);
    if (!r.ok) throw new Error(r.error);
    finish('Unlocked.');
  };

  const run = async () => {
    setBusy(true); setError('');
    try { await (mode === 'setup' ? setup() : unlock()); }
    catch (e) { setError((e as DOMException).name === 'NotAllowedError' ? 'Cancelled, or the request timed out.' : (e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="relative isolate flex min-h-screen flex-col items-center justify-center gap-4 p-5 text-center">
      <CipherBackground fixed className="-z-10" />
      <Logo />
      <div className="pane flex w-full flex-col items-center gap-3.5 px-5 py-6">
      <Tile size="xl" tone={done ? 'ok' : 'primary'}>{done ? <CheckCircle2 size={30} /> : <Fingerprint size={30} />}</Tile>
      <h1 className="text-[18px] font-bold text-fg">{done || (mode === 'setup' ? 'Unlock with fingerprint or face' : 'Unlock Moments')}</h1>
      {!done && <p className="max-w-[300px] text-[13px] text-muted">{mode === 'setup' ? 'Use Windows Hello or Touch ID instead of typing your password. Your keys are wrapped on this device; nothing new is sent to Moments.' : 'Confirm with Windows Hello or Touch ID.'}</p>}
      {error && <p role="alert" className="max-w-[300px] text-[12.5px] font-medium text-danger">{error}</p>}
      {!done && (
        <button type="button" disabled={busy || !status} onClick={() => void run()} className="glass glass-primary mt-1 h-11 w-full text-[14.5px] font-semibold">
          {busy ? <Loader2 size={17} className="animate-spin" /> : <Fingerprint size={17} />}{mode === 'setup' ? 'Set up' : 'Continue'}
        </button>
      )}
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><GlassFilter /><App /></StrictMode>);
