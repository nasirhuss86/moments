import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { cn } from '../../utils/format';
import { Sheet } from './Sheet';

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
}
export type MenuEntry = MenuItem | 'separator';

interface PopoverProps {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  align?: 'start' | 'end';
  width?: number;
  className?: string;
}

/** Floating glass panel anchored to an element. */
export function Popover({ anchor, open, onClose, children, align = 'end', width = 232, className }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; origin: string } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const place = () => {
      const r = anchor.current!.getBoundingClientRect();
      const h = ref.current?.offsetHeight ?? 240;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = align === 'end' ? r.right - width : r.left;
      left = Math.min(Math.max(8, left), vw - width - 8);
      const below = r.bottom + 8;
      const flip = below + h > vh - 8 && r.top - 8 - h > 8;
      const top = flip ? r.top - 8 - h : below;
      setPos({ top, left, origin: `${flip ? 'bottom' : 'top'} ${align === 'end' ? 'right' : 'left'}` });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, anchor, align, width]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return;
      closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
        anchor.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, anchor]);

  if (!open) return null;
  return createPortal(
    <div
      ref={ref}
      className={cn('liquid-glass liquid-glass-panel anim-menu-in fixed z-[90] rounded-[20px] p-1.5', className)}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, width, transformOrigin: pos?.origin }}
    >
      {children}
    </div>,
    document.body,
  );
}

function MenuList({ items, onDone, large }: { items: MenuEntry[]; onDone: () => void; large?: boolean }) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (large) return;
    listRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
  }, [large]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const els = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
    const i = els.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % els.length : (i - 1 + els.length) % els.length;
    els[next]?.focus();
  };

  return (
    <div ref={listRef} role="menu" onKeyDown={onKeyDown} className={cn(large && 'overflow-hidden rounded-2xl bg-surface-2')}>
      {items.map((it, i) =>
        it === 'separator' ? (
          <div key={`s${i}`} className={cn('bg-line', large ? 'h-px' : 'mx-2.5 my-1 h-px')} />
        ) : (
          <button
            key={it.label}
            type="button"
            role="menuitem"
            disabled={it.disabled}
            onClick={() => {
              onDone();
              it.onSelect();
            }}
            className={cn(
              'flex w-full items-center gap-3 text-left font-medium outline-none transition-colors disabled:opacity-40',
              large
                ? 'h-[52px] px-4 text-[16px] active:bg-fg/5 [&+button]:border-t [&+button]:border-line'
                : 'h-10 rounded-[12px] px-3 text-[14px] hover:bg-fg/[0.06] focus-visible:bg-fg/[0.06]',
              it.danger ? 'text-danger' : 'text-fg',
            )}
          >
            {it.icon && <it.icon size={large ? 20 : 17} strokeWidth={2} className={it.danger ? '' : 'text-muted'} aria-hidden />}
            <span className="flex-1 truncate">{it.label}</span>
            {it.checked && <span className="size-2 rounded-full bg-primary-soft-fg" aria-label="selected" />}
          </button>
        ),
      )}
    </div>
  );
}

interface MenuProps {
  items: MenuEntry[];
  /** Render the trigger. Spread `props` onto the button. */
  trigger: (props: {
    ref: RefObject<HTMLButtonElement | null>;
    onClick: (e: React.MouseEvent) => void;
    'aria-haspopup': 'menu';
    'aria-expanded': boolean;
  }) => ReactNode;
  align?: 'start' | 'end';
  title?: string;
  width?: number;
}

/** Dropdown on pointer devices, action sheet on phones. */
export function Menu({ items, trigger, align = 'end', title, width }: MenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const wide = useMediaQuery('(min-width: 640px)');

  return (
    <>
      {trigger({
        ref,
        onClick: (e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        },
        'aria-haspopup': 'menu',
        'aria-expanded': open,
      })}
      {wide ? (
        <Popover anchor={ref} open={open} onClose={() => setOpen(false)} align={align} width={width}>
          <MenuList items={items} onDone={() => setOpen(false)} />
        </Popover>
      ) : (
        <Sheet open={open} onClose={() => setOpen(false)} title={title} hideClose>
          <MenuList items={items} onDone={() => setOpen(false)} large />
        </Sheet>
      )}
    </>
  );
}
