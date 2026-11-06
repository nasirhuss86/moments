import { Link } from 'react-router-dom';
import { ChevronRight, CloudCog } from 'lucide-react';
import { useProcessing } from '../../stores/processing';
import { pluralize, cn } from '../../utils/format';

/** Tells the user some uploads are still being processed by storage. */
export function ProcessingBanner({ className }: { className?: string }) {
  const count = useProcessing((s) => Object.keys(s.items).length);
  if (!count) return null;
  return (
    <Link
      to="/processing"
      className={cn(
        'anim-pop-in flex items-center gap-3 rounded-2xl bg-[#fff6e5] px-3.5 py-2.5 text-[13.5px] text-[#7a4b00] shadow-[inset_0_0_0_1px_rgb(245_184_61/0.35)] transition-colors hover:bg-[#ffefd1] dark:bg-[#f5b83d]/10 dark:text-[#f8cf7a] dark:hover:bg-[#f5b83d]/15',
        className,
      )}
    >
      <CloudCog size={18} className="shrink-0 animate-pulse" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="font-semibold">{pluralize(count, 'item')} still processing.</span>
        <span className="hidden sm:inline"> Safe, and already visible on this device.</span>
      </span>
      <span className="flex shrink-0 items-center font-semibold">
        View <ChevronRight size={16} />
      </span>
    </Link>
  );
}
