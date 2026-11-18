import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './inline.css';
import { AlertTriangle, KeyRound, Loader2, Lock, RefreshCw, ShieldCheck, X } from '../../../src/components/ui/icons';
import { LogoMark } from '../../../src/components/ui/Logo';
import { Segmented } from '../../../src/components/ui/Primitives';
import { initTheme } from '../shared/theme';
import { syncGlassVars } from '../shared/liquidGlass';
import type { FrameWarning, InlineMenu, InlineRequest, SaveInfo, WarnInfo } from '../shared/protocol';

/**
 * The in-page menu and save bar. This page is extension-origin, framed by the content script, so
 * the website can't read entry names or restyle it. It knows only its nonce (from the URL hash);
 * the background decides which tab/frame/site that nonce belongs to.
 */

initTheme();
syncGlassVars();

const [mode, nonce] = location.hash.slice(1).split(':');

type Body<T> = T extends unknown ? Omit<T, 'v' | 'nonce'> : never;
async function send<T>(msg: Body<InlineRequest>): Promise<T> {
  let r: { ok: boolean; data?: T; error?: string } | undefined;
  try {
    r = (await chrome.runtime.sendMessage({ v: 1, nonce, ...msg })) as typeof r;
  } catch (e) {
    // The extension was reloaded or updated under this prompt (the page removes it shortly).
    if (/context invalidated/i.test(String((e as Error)?.message))) throw new Error('Moments was updated. Reload this page to use it.');
    throw e;
  }
  if (!r?.ok) throw new Error(r?.error || 'Moments isn’t responding.');
  return r.data as T;
}

const close = () => void send({ type: 'inline.close' }).catch(() => {});

const WARN_TITLE: Record<FrameWarning['kind'], string> = {
  'cross-origin': 'This form is inside another site',
  insecure: 'This page isn’t secure (http)',
  'form-insecure': 'This form sends your password over http',
  'form-elsewhere': 'This form sends your login to another site',
};
function warnText(w: FrameWarning) {
  if (w.kind === 'cross-origin') return <>The form comes from <b className="text-fg">{w.frameOrigin}</b>, not the page you’re on.</>;
  if (w.kind === 'insecure') return 'Your login could be read in transit.';
  if (w.kind === 'form-insecure') return <>It submits to <b className="text-fg">{w.formOrigin}</b> without encryption.</>;
  return <>It submits to <b className="text-fg">{w.formOrigin}</b>, not {w.frameOrigin}.</>;
}
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

/**
 * Glass frame body. When the content is taller than the frame (a breach warning, a long error), it
 * asks for more height instead of being clipped.
 */
function Shell({ children }: { children: React.ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    const asked = { height: 0 };
    const ro = new ResizeObserver(() => {
      const need = Math.ceil(el.getBoundingClientRect().height);
      if (need > window.innerHeight + 1 && need !== asked.height) { asked.height = need; void send({ type: 'inline.resize', height: Math.min(800, need) }).catch(() => {}); }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="bar-glass flex min-h-screen flex-col overflow-hidden text-[13.5px]">
      <div ref={inner} className="flex flex-1 flex-col">{children}</div>
    </div>
  );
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
          <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle size={14} className="text-amber-600" />{WARN_TITLE[data.warning.kind]}</p>
          <p className="mt-0.5 text-muted">{warnText(data.warning)}</p>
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

  const [waiting, setWaiting] = useState(false);
  const decide = async (action: 'save' | 'update' | 'never' | 'dismiss' | 'unlock') => {
    setBusy(true); setError('');
    try {
      await send({ type: 'inline.save.decide', action, name, matchRule: rule });
      if (action === 'save' || action === 'update') setDone(action === 'save' ? 'Saved to Moments' : 'Password updated');
      if (action === 'unlock') { setWaiting(true); setBusy(false); }
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };

  if (done) return <Shell><p className="flex flex-1 items-center justify-center gap-2 p-4 font-semibold text-fg"><ShieldCheck size={16} className="text-primary" />{done}</p></Shell>;
  if (!info) return <Shell><p className="p-4 text-muted">{error || 'Loading…'}</p></Shell>;
  if (info.mode === 'unlock') {
    // Submitted while the extension was locked or signed out: ask anyway, like a browser password manager.
    return (
      <Shell>
        <div className="flex items-start gap-2.5 p-3 pb-2">
          <LogoMark className="mt-0.5 h-[15px] w-[22px] shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-fg">Save this password in Moments?</p>
            <p className="truncate text-[12.5px] text-muted" title={info.site}>{info.username || 'No username'} on {info.siteName}</p>
            <p className="mt-0.5 flex items-center gap-1 text-[12px] text-muted"><Lock size={12} />{waiting ? (info.signedIn ? 'Unlock in the Moments window. This prompt updates once you do.' : 'Sign in in the Moments window. This prompt updates once you do.') : (info.signedIn ? 'Moments is locked.' : 'This browser isn’t signed in to Moments.')}</p>
          </div>
          <button type="button" aria-label="Close" className="ghost size-7 shrink-0 text-muted" onClick={() => void decide('dismiss')}><X size={15} /></button>
        </div>
        {error && <p className="px-3 pt-1 text-[12px] text-danger">{error}</p>}
        <div className="mt-auto flex items-center gap-2 p-3">
          <button type="button" disabled={busy} className="text-[12.5px] font-medium text-muted hover:text-fg" onClick={() => void decide('never')}>Never for this site</button>
          <button type="button" disabled={busy} className="glass ml-auto h-9 px-3.5 text-[13px] font-semibold" onClick={() => void decide('dismiss')}>Not now</button>
          <button type="button" disabled={busy} className="glass glass-primary h-9 px-4 text-[13px] font-semibold" onClick={() => void decide('unlock')}>{info.signedIn ? 'Unlock to save' : 'Sign in to save'}</button>
        </div>
      </Shell>
    );
  }
  return (
    <Shell>
      <div className="flex items-start gap-2.5 p-3 pb-2">
        <LogoMark className="mt-0.5 h-[15px] w-[22px] shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-fg" title={info.origin}>{info.mode === 'save' ? `Save login for ${info.siteName}?` : `Update password for ${info.siteName}?`}</p>
          <p className="truncate text-[12.5px] text-muted" title={`${info.username} · ${info.site}`}>{info.username || 'No username'} · {info.site}</p>
          {!!info.breaches && <p className="mt-0.5 flex items-center gap-1 text-[12px] font-medium text-danger"><AlertTriangle size={12} />This password appeared in {info.breaches.toLocaleString()} data breaches. Consider changing it.</p>}
        </div>
        <button type="button" aria-label="Close" className="ghost size-7 shrink-0 text-muted" onClick={() => void decide('dismiss')}><X size={15} /></button>
      </div>
      {info.mode === 'save' && (
        <div className="flex flex-col gap-2 px-3">
          <label className="field-glass flex h-10 items-center gap-2 rounded-full px-3.5">
            <span className="shrink-0 text-[12px] font-medium text-muted">Name</span>
            <input className="h-full min-w-0 flex-1 bg-transparent text-[13.5px] font-semibold text-fg outline-none" aria-label="Name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </label>
          <Segmented
            label="Match"
            className="w-full"
            value={rule}
            onChange={setRule}
            options={[{ value: 'domain', label: 'Whole site' }, { value: 'hostname', label: 'This host' }, { value: 'exact', label: 'This page' }]}
          />
        </div>
      )}
      {error && <p className="px-3 pt-1 text-[12px] text-danger">{error}</p>}
      <div className="mt-auto flex items-center gap-2 p-3">
        <button type="button" disabled={busy} className="text-[12.5px] font-medium text-muted hover:text-fg" onClick={() => void decide('never')}>Never for this site</button>
        <button type="button" disabled={busy} className="glass ml-auto h-9 px-3.5 text-[13px] font-semibold" onClick={() => void decide('dismiss')}>Not now</button>
        <button type="button" disabled={busy} className="glass glass-primary h-9 px-4 text-[13px] font-semibold" onClick={() => void decide(info.mode)}>{info.mode === 'save' ? 'Save' : 'Update'}</button>
      </div>
    </Shell>
  );
}

/** Full-width security warning: a saved password typed on the wrong site, or a lookalike of a site you use. */
function WarnBar() {
  const [info, setInfo] = useState<WarnInfo | null>(null);
  const [confirmTrust, setConfirmTrust] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { void send<WarnInfo>({ type: 'inline.warn.info' }).then(setInfo, (e: Error) => setError(e.message)); }, []);
  const decide = (action: 'leave' | 'trust' | 'dismiss') => void send({ type: 'inline.warn.decide', action }).catch((e: Error) => setError(e.message));
  if (!info) return <div className="flex h-screen items-center bg-red-700 px-5 text-[14px] text-white">{error || 'Checking…'}</div>;
  return (
    <div className="flex h-screen items-center gap-4 bg-[#b42318] px-5 text-white" role="alert">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white/15"><AlertTriangle size={22} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-[16px] font-bold">{info.kind === 'wrong-site' ? 'This might be a fake site' : 'This site looks like one you use'}</p>
        <p className="mt-0.5 text-[13.5px] text-white/90">
          {info.kind === 'wrong-site'
            ? <>You saved this password for <b>{info.savedFor}</b>. This page is <b>{info.site}</b>.</>
            : <><b>{info.site}</b> looks like <b>{info.savedFor}</b>, where you have a saved login. Check the address before you sign in.</>}
        </p>
        {error && <p className="text-[12px] text-white/80">{error}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {info.kind === 'wrong-site' && (confirmTrust
          ? <button type="button" className="h-9 rounded-full px-3 text-[13px] font-semibold text-white/90 underline" onClick={() => decide('trust')}>Yes, add {info.site} to {info.entryName}</button>
          : <button type="button" className="h-9 rounded-full px-3 text-[13px] font-semibold text-white/80 hover:text-white" onClick={() => setConfirmTrust(true)}>I trust this site</button>)}
        {info.kind === 'lookalike' && <button type="button" className="h-9 rounded-full px-3 text-[13px] font-semibold text-white/80 hover:text-white" onClick={() => decide('dismiss')}>I understand</button>}
        <button type="button" autoFocus className="h-10 rounded-full bg-white px-5 text-[14px] font-bold text-[#b42318]" onClick={() => decide('leave')}>Leave page</button>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode>{mode === 'save' ? <SaveBar /> : mode === 'warn' ? <WarnBar /> : <Menu />}</StrictMode>);
