import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, type LucideIcon } from 'lucide-react';
import { cn } from '../../utils/format';
import { Popover } from './Menu';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  icon?: LucideIcon;
  detail?: string;
}

interface SelectProps<T extends string> {
  label: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  compact?: boolean;
}

/** Select-only listbox with a liquid-glass trigger and option panel. */
export function Select<T extends string>({ label, value, options, onChange, className, compact = false }: SelectProps<T>) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [menuWidth, setMenuWidth] = useState(280);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const selected = options[selectedIndex];
  const SelectedIcon = selected?.icon;

  useEffect(() => {
    if (!open || options.length === 0) return;
    const index = Math.min(activeIndex, options.length - 1);
    const frame = window.requestAnimationFrame(() => optionRefs.current[index]?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open, activeIndex, options.length]);

  const showOptions = () => {
    const anchorWidth = triggerRef.current?.getBoundingClientRect().width ?? 280;
    setMenuWidth(Math.min(anchorWidth, Math.max(0, document.documentElement.clientWidth - 16)));
    setActiveIndex(selectedIndex);
    setOpen(true);
  };

  const closeOptions = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) window.requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const choose = (option: SelectOption<T>) => {
    onChange(option.value);
    closeOptions(true);
  };

  const onTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    if (!open) showOptions();
  };

  const onOptionKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const next = event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? options.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length;
      setActiveIndex(next);
      optionRefs.current[next]?.focus();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(options[index]!);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeOptions(true);
    } else if (event.key === 'Tab') {
      closeOptions();
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        disabled={options.length === 0}
        onClick={() => open ? closeOptions() : showOptions()}
        onKeyDown={onTriggerKeyDown}
        className={cn(
          'liquid-glass liquid-glass-panel flex w-full items-center justify-between gap-3 rounded-[14px] border border-line px-3.5 text-left font-medium text-fg transition-[border-color,box-shadow] hover:border-primary/30 focus-visible:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-50',
          compact ? 'h-10 text-[12px] rounded-xl px-3' : 'h-11 text-[14px]',
          className,
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          {SelectedIcon && <SelectedIcon size={15} strokeWidth={2} className="shrink-0 text-primary" aria-hidden />}
          <span className="min-w-0 truncate" title={selected?.label}>{selected?.label ?? 'No options available'}</span>
        </span>
        <ChevronDown size={16} strokeWidth={2} className={cn('shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
      </button>

      <Popover
        anchor={triggerRef}
        open={open}
        onClose={() => closeOptions()}
        align="start"
        width={menuWidth}
        className="select-popover-menu max-h-[min(19rem,60dvh)] max-w-[calc(100vw-1rem)] overflow-hidden border border-line shadow-[0_18px_48px_-26px_rgb(0_0_0/0.65)]"
      >
        <div id={`${id}-options`} role="listbox" aria-label={label} className="flex min-w-0 flex-col gap-0.5 overflow-x-hidden" style={{ maxHeight: `min(18.25rem, calc(60dvh - 0.75rem))`, overflowY: 'auto', overflowX: 'hidden', overscrollBehaviorY: 'contain' }}>
          {options.map((option, index) => {
            const isSelected = option.value === value;
            const OptionIcon = option.icon;
            return (
              <button
                key={option.value}
                ref={(node) => { optionRefs.current[index] = node; }}
                id={`${id}-option-${index}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => choose(option)}
                onMouseEnter={() => setActiveIndex(index)}
                onKeyDown={(event) => onOptionKeyDown(event, index)}
                className={cn(
                  'flex min-h-10 min-w-0 w-full shrink-0 items-center gap-2.5 overflow-hidden rounded-[11px] px-3 text-left text-[13.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
                  isSelected ? 'bg-primary-soft text-primary-soft-fg font-semibold' : 'text-fg hover:bg-fg/[0.055]',
                )}
              >
                {OptionIcon && <OptionIcon size={15} strokeWidth={2} className="shrink-0 text-primary" aria-hidden />}
                <span className="min-w-0 flex-1 truncate whitespace-nowrap" title={option.label}>{option.label}</span>
                {option.detail && <span className="shrink-0 text-[11px] font-medium text-muted">{option.detail}</span>}
                {isSelected && <Check size={15} strokeWidth={2.4} className="shrink-0" aria-hidden />}
              </button>
            );
          })}
        </div>
      </Popover>
    </>
  );
}
