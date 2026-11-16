import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './inline.css';
import { AlertTriangle, KeyRound, Loader2, Lock, RefreshCw, ShieldCheck, X } from '../../../src/components/ui/icons';
import { LogoMark } from '../../../src/components/ui/Logo';
import type { InlineMenu, InlineRequest, SaveInfo } from '../shared/protocol';

/**
 * The in-page menu and save bar. This page is extension-origin, framed by the content script, so
 * the website can't read entry names or restyle it. It knows only its nonce (from the URL hash);
 * the background decides which tab/frame/site that nonce belongs to.
 */

const dark = window.matchMedia('(prefers-color-scheme: dark)');
document.documentElement.classList.toggle('dark', dark.matches);

const [mode, nonce] = location.hash.slice(1).split(':');

type Body<T> = T extends unknown ? Omit<T, 'v' | 'nonce'> : never;
async function send<T>(msg: Body<InlineRequest>): Promise<T> {
  const r = (await chrome.runtime.sendMessage({ v: 1, nonce, ...msg })) as { ok: boolean; data?: T; error?: string } | undefined;
  if (!r?.ok) throw new Error(r?.error || 'Moments isn’t responding.');
  return r.data as T;
}

const close = () => void send({ type: 'inline.close' }).catch(() => {});
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="sheet-surface flex min-h-screen flex-col overflow-hidden rounded-[14px] text-[13.5px]">{children}</div>;
}

function Menu() {
  const [data, setData] = useState<InlineMenu | null>(null);
  const [error, setError] = useState('');
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void send<InlineMenu>({ type: 'inline.menu' }).then(setData, (e: Error) => setError(e.message)); }, []);

  const act = async (msg: Body<InlineRequest>) => {
    setBusy(true); setError('');
    try { await send(msg); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  if (error && !data) return <Shell><p className="p-4 text-danger">{error}</p></Shell>;
  if (!data) return <Shell><div className="flex flex-1 items-center justify-center p-4"><Loader2 size={18} className="animate-spin text-muted" /></div></Shell>;
  if (data.locked) {
    return (
      <Shell>
        <div className="flex items-center gap-3 p-4">
          <span className="flex size-9 items-center justify-center rounded-[11px] bg-primary-soft text-primary"><Lock size={17} /></span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-fg">Moments is locked</p>
            <button type="button" className="text-[12.5px] font-semibold text-primary" onClick={() => void chrome.action.openPopup().catch(() => setError('Click the Moments icon in your toolbar to unlock.'))}>Unlock</button>
            {error && <p className="text-[12px] text-muted">{error}</p>}
          </div>
        </div>
      </Shell>
    );
  }
  const blocked = Boolean(data.warning) && !force;
  const generate = data.formKind === 'signup' || data.formKind === 'change';
  return (
    <Shell>
      <header className="flex h-11 items-center gap-2 border-b border-line px-3">
        <LogoMark className="h-[15px] w-[22px]" />
        <span className="min-w-0 flex-1 truncate font-semibold text-fg">{data.site}</span>
        <button type="button" aria-label="Close" className="ghost size-7 text-muted" onClick={close}><X size={15} /></button>
      </header>
      {data.warning && (
        <div className="m-2 rounded-[10px] bg-amber-500/12 p-2.5 text-[12.5px] text-fg">
          <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle size={14} className="text-amber-600" />{data.warning.kind === 'cross-origin' ? 'This form is inside another site' : 'This page isn’t secure (http)'}</p>
          <p className="mt-0.5 text-muted">{data.warning.kind === 'cross-origin' ? <>The form comes from <b className="text-fg">{data.warning.frameOrigin}</b>, not the page you’re on.</> : 'Your login could be read in transit.'}</p>
          {!force && <button type="button" className="mt-1 font-semibold text-primary" onClick={() => setForce(true)}>Fill anyway on {data.warning.frameOrigin}</button>}
        </div>
      )}
      <ul className={blocked ? 'pointer-events-none opacity-40' : ''}>
        {data.entries.length === 0 && <li className="px-3 py-3 text-muted">{data.formKind === 'otp' ? `No 2FA codes saved for ${data.site}.` : `No saved logins for ${data.site}.`}</li>}
        {data.entries.map((e) => (
          <li key={e.id}>
            <button type="button" disabled={busy || blocked} className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-fg/[0.05]" onClick={() => void act({ type: data.formKind === 'otp' ? 'inline.fillOtp' : 'inline.fill', entryId: e.id, force })}>
              <span className="flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-primary-soft text-primary"><KeyRound size={14} /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-fg">{e.name}</span>
                <span className="block truncate text-[12px] text-muted">{data.formKind === 'otp' ? 'Fill 2FA code' : e.maskedUsername || 'No username'}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {generate && (
        <button type="button" disabled={busy || blocked} className="flex items-center gap-2.5 border-t border-line px-3 py-2.5 text-left font-medium text-primary hover:bg-fg/[0.05] disabled:opacity-40" onClick={() => void act({ type: 'inline.generate', force })}>
          <RefreshCw size={15} /> Use a strong generated password
        </button>
      )}
      {error && <p className="px-3 pb-2 text-[12px] text-danger">{error}</p>}
    </Shell>
  );
}

function SaveBar() {
  const [info, setInfo] = useState<SaveInfo | null>(null);
  const [name, setName] = useState('');
  const [rule, setRule] = useState<'domain' | 'hostname' | 'exact'>('domain');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  useEffect(() => { void send<SaveInfo>({ type: 'inline.save.info' }).then((i) => { setInfo(i); setName(i.suggestedName); }, (e: Error) => setError(e.message)); }, []);

  const decide = async (action: 'save' | 'update' | 'never' | 'dismiss') => {
    setBusy(true); setError('');
    try {
      await send({ type: 'inline.save.decide', action, name, matchRule: rule });
      if (action === 'save' || action === 'update') setDone(action === 'save' ? 'Saved to Moments' : 'Password updated');
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };

  if (done) return <Shell><p className="flex flex-1 items-center justify-center gap-2 p-4 font-semibold text-fg"><ShieldCheck size={16} className="text-primary" />{done}</p></Shell>;
  if (!info) return <Shell><p className="p-4 text-muted">{error || 'Loading…'}</p></Shell>;
  return (
    <Shell>
      <div className="flex items-start gap-2.5 p-3 pb-2">
        <LogoMark className="mt-0.5 h-[15px] w-[22px] shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-fg">{info.mode === 'save' ? `Save login for ${info.site}?` : `Update password for ${info.site}?`}</p>
          <p className="truncate text-[12.5px] text-muted">{info.username || 'No username'} · encrypted on this device</p>
        </div>
        <button type="button" aria-label="Close" className="ghost size-7 shrink-0 text-muted" onClick={() => void decide('dismiss')}><X size={15} /></button>
      </div>
      {info.mode === 'save' && (
        <div className="flex gap-2 px-3">
          <input className="input h-9 min-w-0 flex-1 text-[13px]" aria-label="Name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          <select className="input h-9 w-[118px] text-[12.5px]" aria-label="Match" value={rule} onChange={(e) => setRule(e.target.value as typeof rule)}>
            <option value="domain">Whole site</option>
            <option value="hostname">This host</option>
            <option value="exact">This page</option>
          </select>
        </div>
      )}
      {error && <p className="px-3 pt-1 text-[12px] text-danger">{error}</p>}
      <div className="mt-auto flex items-center gap-2 p-3">
        <button type="button" disabled={busy} className="text-[12.5px] font-medium text-muted hover:text-fg" onClick={() => void decide('never')}>Never for this site</button>
        <button type="button" disabled={busy} className="ml-auto h-9 rounded-full px-3 text-[13px] font-semibold text-fg hover:bg-fg/[0.06]" onClick={() => void decide('dismiss')}>Not now</button>
        <button type="button" disabled={busy} className="h-9 rounded-full bg-primary px-4 text-[13px] font-semibold text-white disabled:opacity-60" onClick={() => void decide(info.mode)}>{info.mode === 'save' ? 'Save' : 'Update'}</button>
      </div>
    </Shell>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode>{mode === 'save' ? <SaveBar /> : <Menu />}</StrictMode>);
