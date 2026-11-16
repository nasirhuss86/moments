import type { PopupRequest, PopupResponse } from '../shared/protocol';

type Body<T> = T extends unknown ? Omit<T, 'v'> : never;
export type PopupMessage = Body<PopupRequest>;

/** Sends a popup request to the background worker; never throws. */
export async function send(msg: PopupMessage): Promise<PopupResponse> {
  try {
    const r = (await chrome.runtime.sendMessage({ v: 1, ...msg })) as PopupResponse | undefined;
    return r ?? { ok: false, error: 'The extension isn’t responding. Close and reopen it.' };
  } catch {
    return { ok: false, error: 'The extension isn’t responding. Close and reopen it.' };
  }
}

/** Round liquid-glass icon button, as on the website. */
export function IconBtn({ label, onClick, children, danger }: { label: string; onClick: () => void; children: React.ReactNode; danger?: boolean }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick} className={`glass size-8 !shrink-0 !gap-0 !p-0 ${danger ? 'glass-danger' : 'text-muted hover:text-fg'}`}>{children}</button>;
}

const TILE = { md: 'size-9 !rounded-[12px]', lg: 'size-12 !rounded-[16px]', xl: 'size-16 !rounded-[22px]' } as const;
export type TileTone = 'primary' | 'warn' | 'ok';
const TONE: Record<TileTone, string> = {
  primary: 'bg-primary-soft text-primary',
  warn: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
  ok: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300',
};

/** Glass icon tile used beside rows and headings. */
export function Tile({ children, size = 'md', tone = 'primary', className = '' }: { children: React.ReactNode; size?: keyof typeof TILE; tone?: TileTone; className?: string }) {
  return <span aria-hidden className={`glass !shrink-0 !gap-0 ${TILE[size]} ${TONE[tone]} ${className}`}>{children}</span>;
}

/** iOS-style switch, like the website's Settings toggles. */
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={onChange}
      className={`relative inline-flex h-[26px] w-[46px] shrink-0 rounded-full p-[3px] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${checked ? 'bg-primary' : 'bg-black/15 dark:bg-white/20'}`}>
      <span aria-hidden className={`size-5 rounded-full bg-white shadow-[0_2px_6px_rgb(0_0_0/0.25)] transition-transform duration-200 ${checked ? 'translate-x-5' : 'translate-x-0'}`} />
    </button>
  );
}
