import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Check, Copy, Download, FolderOpen, KeyRound, RefreshCw, ShieldCheck } from '../components/ui/icons';
import { Logo } from '../components/ui/Logo';
import { CipherBackground } from '../components/ui/CipherBackground';
import { formatBytes } from '../utils/format';

/**
 * Install page for the browser extension. It isn't on the Chrome Web Store, so people download the
 * zip the site builds on every deploy (extension/build.mjs --publish) and add it with "Load unpacked".
 */
const ZIP = '/downloads/moments-extension.zip';
type Info = { version: string; size: number; sha256: string; minimumChrome?: string };

type Browser = { name: string; page: string; ok: true } | { name: string; ok: false; why: string };
function detectBrowser(): Browser {
  const ua = navigator.userAgent;
  if (/Android|iPhone|iPad|Mobile/i.test(ua)) return { name: 'this device', ok: false, why: 'Browser extensions need a desktop browser. Open this page on your computer.' };
  if (/Firefox\//.test(ua)) return { name: 'Firefox', ok: false, why: 'This version is for Chrome, Edge, Brave, Opera and other Chromium browsers. Open this page in one of them.' };
  if (/Safari\//.test(ua) && !/Chrome\/|Chromium\//.test(ua)) return { name: 'Safari', ok: false, why: 'This version is for Chrome, Edge, Brave, Opera and other Chromium browsers. Open this page in one of them.' };
  if (/Edg\//.test(ua)) return { name: 'Edge', page: 'edge://extensions', ok: true };
  if (/OPR\//.test(ua)) return { name: 'Opera', page: 'opera://extensions', ok: true };
  if ((navigator as Navigator & { brave?: unknown }).brave) return { name: 'Brave', page: 'brave://extensions', ok: true };
  return { name: 'Chrome', page: 'chrome://extensions', ok: true };
}

function CopyChip({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); })}
      className="glass inline-flex h-8 items-center gap-1.5 rounded-full px-3 font-mono text-[12.5px] font-semibold"
      aria-label={`Copy ${text}`}
    >
      {text} {copied ? <Check size={14} className="text-[#22a06b]" /> : <Copy size={14} className="text-muted" />}
    </button>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-4">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-[14px] font-bold text-primary">{n}</span>
      <div className="min-w-0 flex-1 pt-1">
        <p className="text-[15px] font-semibold text-fg">{title}</p>
        <div className="mt-1 text-[13.5px] leading-relaxed text-muted">{children}</div>
      </div>
    </li>
  );
}

const Kbd = ({ children }: { children: ReactNode }) => (
  <b className="rounded-md bg-surface-3/70 px-1.5 py-0.5 text-[12.5px] font-semibold text-fg">{children}</b>
);

export default function GetExtension() {
  const [info, setInfo] = useState<Info | null>(null);
  const [browser] = useState(detectBrowser);

  useEffect(() => {
    document.title = 'Get the browser extension · Moments';
    const controller = new AbortController();
    fetch('/downloads/extension.json', { cache: 'no-store', signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Info | null) => { if (d && typeof d.version === 'string') setInfo(d); })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const extPage = browser.ok ? browser.page : 'chrome://extensions';

  return (
    <div className="relative flex min-h-dvh justify-center overflow-hidden bg-sidebar px-4 py-10 sm:py-14">
      <CipherBackground />
      <div className="relative w-full max-w-[620px]">
        <Link to="/" className="mb-5 inline-flex items-center gap-1.5 text-[13px] font-semibold text-muted hover:text-fg">
          <ArrowLeft size={15} /> Moments
        </Link>

        <section className="liquid-glass auth-glass anim-glass-in rounded-[30px] p-7 sm:p-9">
          <Logo />
          <h1 className="mt-6 text-[28px] font-extrabold leading-tight tracking-[-0.03em] text-fg">Moments for your browser</h1>
          <p className="mt-2 text-[14.5px] leading-relaxed text-muted">
            Fill and save passwords, one-time codes and logins from your Secure Vault on any site. Everything is encrypted on your
            computer, the same as the website.
          </p>

          {!browser.ok ? (
            <p className="mt-6 flex gap-3 rounded-2xl bg-[#fff6e5] p-4 text-[13.5px] leading-snug text-[#7a4b00] dark:bg-[#f5b83d]/10 dark:text-[#f8cf7a]">
              <AlertTriangle size={18} className="mt-0.5 shrink-0" /> {browser.why}
            </p>
          ) : null}

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
            <a href={ZIP} download="moments-extension.zip" className="glass glass-primary inline-flex h-12 items-center justify-center gap-2 rounded-full px-6 text-[15px] font-semibold">
              <Download size={18} /> Download for {browser.ok ? browser.name : 'Chrome'}
            </a>
            <span className="text-[12.5px] text-subtle">
              {info ? `Version ${info.version} · ${formatBytes(info.size)} · zip` : 'Zip file'}
            </span>
          </div>
        </section>

        <section className="liquid-glass auth-glass anim-glass-in mt-5 rounded-[30px] p-7 sm:p-9">
          <h2 className="text-[19px] font-bold tracking-[-0.02em] text-fg">Install it in about a minute</h2>
          <ol className="mt-5 flex flex-col gap-5">
            <Step n={1} title="Unzip the download">
              Right-click <Kbd>moments-extension.zip</Kbd> and choose <Kbd>Extract all</Kbd> (on a Mac, double-click it). Move the folder
              somewhere it can stay, like Documents: the browser runs the extension from it, so deleting the folder removes the extension.
            </Step>
            <Step n={2} title="Open your browser’s extensions page">
              <span className="block">Paste this into the address bar. Websites can’t link to it directly.</span>
              <span className="mt-2 inline-block"><CopyChip text={extPage} /></span>
            </Step>
            <Step n={3} title="Turn on Developer mode">
              It’s a switch in the top-right corner (in Edge, on the left side). This allows extensions that aren’t from the store.
            </Step>
            <Step n={4} title="Click “Load unpacked” and pick the folder">
              Choose the folder you unzipped, the one with <Kbd>manifest.json</Kbd> inside. Moments appears in your list of extensions.
            </Step>
            <Step n={5} title="Pin it and sign in">
              Click the puzzle-piece icon next to the address bar, pin Moments, then open it and sign in with your Moments account.
            </Step>
          </ol>
        </section>

        <section className="liquid-glass auth-glass anim-glass-in mt-5 rounded-[30px] p-7 sm:p-9">
          <div className="flex flex-col gap-5">
            <Note icon={<RefreshCw size={17} />} title="Updating">
              The extension tells you when a new version is out. Download it, extract it into the <b>same folder</b> and replace the files,
              then press the reload button on the Moments card in <Kbd>{extPage}</Kbd>. You stay signed in; just unlock again.
            </Note>
            <Note icon={<FolderOpen size={17} />} title="Moving to another folder">
              Loading it from a new folder installs a separate copy, so you’ll sign in again there. Remove the old one first.
            </Note>
            <Note icon={<ShieldCheck size={17} />} title="Why not the Chrome Web Store?">
              Moments isn’t listed there, so your browser treats it like an extension you’re developing. It asks only for your Moments
              account by default, and for other sites only when you turn on filling for them.
              {info && <span className="mt-2 block break-all font-mono text-[11.5px] text-subtle">SHA-256 {info.sha256}</span>}
            </Note>
            <Note icon={<KeyRound size={17} />} title="Needs a Moments account">
              <Link to="/signup" className="font-semibold text-primary">Create one</Link> or <Link to="/login" className="font-semibold text-primary">sign in</Link> on the website first, then use the same username and password in the extension.
            </Note>
          </div>
        </section>
      </div>
    </div>
  );
}

function Note({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="flex gap-3.5">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-primary-soft text-primary">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[14.5px] font-semibold text-fg">{title}</p>
        <p className="mt-0.5 text-[13.5px] leading-relaxed text-muted">{children}</p>
      </div>
    </div>
  );
}
