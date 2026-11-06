import { useState } from 'react';
import { Check, Copy, Share2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { QrCode } from './QrCode';

/** Copy / native share / QR for a freshly created link. */
export function LinkResult({ url, title, note }: { url: string; title: string; note?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked */
    }
  };
  return (
    <div className="flex flex-col items-center gap-4">
      <QrCode value={url} />
      <div className="flex w-full items-center gap-2 rounded-2xl bg-surface-2 p-1.5 pl-3.5 shadow-[inset_0_0_0_1px_var(--border)]">
        <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Link" className="min-w-0 flex-1 bg-transparent text-[13px] font-medium text-fg outline-none" />
        <Button size="sm" variant="primary" icon={copied ? Check : Copy} onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      {typeof navigator.share === 'function' && (
        <Button icon={Share2} className="w-full" onClick={() => void navigator.share({ title, url }).catch(() => {})}>
          Share via…
        </Button>
      )}
      {note && <p className="text-center text-[12.5px] leading-relaxed text-muted">{note}</p>}
    </div>
  );
}
