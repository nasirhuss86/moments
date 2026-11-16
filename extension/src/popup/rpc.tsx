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

export function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick} className="ghost size-9 text-muted hover:text-fg">{children}</button>;
}
