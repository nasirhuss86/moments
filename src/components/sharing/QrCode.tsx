import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { cn } from '../../utils/format';

/** QR code for a link, rendered locally (the link never goes to a third party). */
export function QrCode({ value, size = 168, className }: { value: string; size?: number; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, { margin: 1, width: size * 2, errorCorrectionLevel: 'M', color: { dark: '#171727', light: '#ffffff' } })
      .then((u) => alive && setSrc(u))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [value, size]);
  return (
    <div className={cn('rounded-2xl bg-white p-2.5 shadow-[0_0_0_1px_var(--border)]', className)} style={{ width: size + 20, height: size + 20 }}>
      {src ? <img src={src} alt="QR code for the link" width={size} height={size} /> : <div className="skeleton size-full rounded-lg" />}
    </div>
  );
}
