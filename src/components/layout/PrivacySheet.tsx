import { KeyRound, Laptop, Search, ShieldCheck } from 'lucide-react';
import { Sheet } from '../ui/Sheet';
import { Button } from '../ui/Button';

const POINTS = [
  {
    icon: Laptop,
    title: 'Encrypted before it leaves',
    body: 'Each file gets its own AES-256 key and is encrypted in 16 MB chunks on this device. Names, dates and locations are encrypted too.',
  },
  {
    icon: KeyRound,
    title: 'Your keys, not ours',
    body: 'File keys are locked with a key made from your password on this device. Our servers and storage only ever see encrypted data.',
  },
  {
    icon: Search,
    title: 'Private search',
    body: 'Names, places, dates and albums are decrypted and searched locally in your browser. Share links carry their key after the “#”, which browsers never send to a server.',
  },
];

export function PrivacySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="sm"
      title={
        <span className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-xl bg-primary-soft text-primary">
            <ShieldCheck size={19} />
          </span>
          How Moments keeps photos private
        </span>
      }
      footer={
        <Button variant="primary" size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={onClose}>
          Got it
        </Button>
      }
    >
      <ul className="flex flex-col gap-5">
        {POINTS.map(({ icon: Icon, title, body }) => (
          <li key={title} className="flex gap-3.5">
            <Icon size={19} className="mt-0.5 shrink-0 text-primary" aria-hidden />
            <div>
              <p className="text-[14.5px] font-semibold text-fg">{title}</p>
              <p className="mt-0.5 text-[13.5px] leading-relaxed text-muted">{body}</p>
            </div>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
