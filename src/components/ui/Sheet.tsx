import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { usePresence, useScrollLock } from '../../hooks/usePresence';
import { cn } from '../../utils/format';
import { IconButton } from './Button';

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  /** Hide the close (×) button in the header. */
  hideClose?: boolean;
  className?: string;
}

const widths = { sm: 'sm:max-w-[400px]', md: 'sm:max-w-[480px]', lg: 'sm:max-w-[720px]' };

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Centered dialog on larger screens, draggable bottom sheet on phones.
 */
export function Sheet({ open, onClose, title, description, children, footer, size = 'md', hideClose, className }: SheetProps) {
  const { mounted, closing } = usePresence(open, 230);
  const isWide = useMediaQuery('(min-width: 640px)');
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useScrollLock(mounted);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const t = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const auto = panel.querySelector<HTMLElement>('[data-autofocus]');
      (auto ?? panel).focus();
    }, 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
      }
      if (e.key === 'Tab' && panelRef.current) {
        const els = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
        if (!els.length) return;
        const first = els[0];
        const last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKey, true);
      prev?.focus?.();
    };
  }, [open]);

  if (!mounted) return null;

  const onDragStart = (e: React.PointerEvent) => {
    if (isWide) return;
    drag.current = { y: e.clientY, dy: 0 };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onDragMove = (e: React.PointerEvent) => {
    if (!drag.current || !panelRef.current) return;
    drag.current.dy = Math.max(0, e.clientY - drag.current.y);
    panelRef.current.style.transform = `translateY(${drag.current.dy}px)`;
    panelRef.current.style.transition = 'none';
  };
  const onDragEnd = () => {
    if (!drag.current || !panelRef.current) return;
    const { dy } = drag.current;
    drag.current = null;
    panelRef.current.style.transition = 'transform 260ms var(--ease)';
    if (dy > 90) onClose();
    else panelRef.current.style.transform = '';
  };

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center sm:p-6" role="presentation">
      <div
        className={cn('absolute inset-0 bg-[var(--scrim)] backdrop-blur-[3px]', closing ? 'anim-fade-out' : 'anim-fade-in')}
        onClick={onClose}
        aria-hidden
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={cn(
          'sheet-surface relative flex max-h-[92dvh] w-full flex-col overflow-hidden outline-none',
          'rounded-t-[28px] sm:rounded-[26px]',
          widths[size],
          isWide ? (closing ? 'anim-pop-out' : 'anim-pop-in') : closing ? 'anim-sheet-out' : 'anim-sheet-in',
          className,
        )}
      >
        {!isWide && (
          <div
            className="flex h-6 shrink-0 cursor-grab touch-none items-center justify-center"
            onPointerDown={onDragStart}
            onPointerMove={onDragMove}
            onPointerUp={onDragEnd}
            onPointerCancel={onDragEnd}
            aria-hidden
          >
            <span className="h-[5px] w-9 rounded-full bg-fg/15" />
          </div>
        )}

        {(title || !hideClose) && (
          <div className={cn('flex shrink-0 items-start gap-3 px-6', isWide ? 'pt-6' : 'pt-1')}>
            <div className="min-w-0 flex-1">
              {title && (
                <h2 id={titleId} className="text-[19px] font-bold leading-tight tracking-[-0.02em] text-fg">
                  {title}
                </h2>
              )}
              {description && (
                <p id={descId} className="mt-1.5 text-[14px] leading-relaxed text-muted">
                  {description}
                </p>
              )}
            </div>
            {!hideClose && <IconButton icon={X} label="Close" size="sm" onClick={onClose} className="-mr-1 -mt-0.5" />}
          </div>
        )}

        {children && <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-5">{children}</div>}

        {footer && (
          <div
            className={cn(
              'flex shrink-0 flex-col-reverse gap-2 px-6 pb-[max(24px,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end sm:pb-6',
              children ? 'pt-1' : 'pt-6',
            )}
          >
            {footer}
          </div>
        )}
        {!footer && !isWide && <div className="pb-safe" />}
      </div>
    </div>,
    document.body,
  );
}
