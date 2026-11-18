import type { ReactNode } from 'react';
import type { AppIcon } from './icons';
import { Check } from './icons';
import { cn } from '../../utils/format';

const AVATAR_HUES = [250, 280, 320, 200, 165, 20, 35];

/** Initials on a soft gradient, colored consistently per name. */
export function Avatar({ src, name, size = 40, className }: { src?: string; name: string; size?: number; className?: string }) {
  if (src) {
    return (
      <img
        src={src}
        alt={name}
        width={size}
        height={size}
        className={cn('shrink-0 rounded-full bg-skeleton object-cover ring-2 ring-surface', className)}
        style={{ width: size, height: size }}
      />
    );
  }
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) | 0;
  const hue = AVATAR_HUES[Math.abs(h) % AVATAR_HUES.length];
  return (
    <span
      aria-label={name}
      role="img"
      className={cn('inline-flex shrink-0 select-none items-center justify-center rounded-full font-bold text-white ring-2 ring-surface', className)}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, size * 0.38),
        background: `linear-gradient(150deg, hsl(${hue} 85% 68%), hsl(${(hue + 30) % 360} 70% 50%))`,
      }}
    >
      {initials}
    </span>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: AppIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('anim-rise-in mx-auto flex max-w-sm flex-col items-center px-6 py-20 text-center', className)}>
      <div className="mb-5 flex size-16 items-center justify-center rounded-[22px] bg-primary-soft text-primary-soft-fg">
        <Icon size={28} strokeWidth={1.8} aria-hidden />
      </div>
      <h3 className="text-[17px] font-bold tracking-[-0.01em] text-fg">{title}</h3>
      {description && <p className="mt-1.5 text-[14px] leading-relaxed text-muted">{description}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: AppIcon;
}

/** Glass segmented control with a sliding lens. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  iconOnly,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: SegmentOption<T>[];
  label: string;
  iconOnly?: boolean;
  className?: string;
}) {
  const found = options.findIndex((o) => o.value === value);
  const idx = Math.max(0, found);
  const w = iconOnly ? 36 : undefined;
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn('glass relative !gap-0 p-1', !iconOnly && 'grid', className)}
      style={!iconOnly ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` } : undefined}
    >
      <span
        aria-hidden
        className={cn(
          'absolute inset-y-1 left-1 rounded-full bg-surface shadow-[0_1px_3px_rgb(30_26_80/0.12),0_0_0_0.5px_rgb(30_26_80/0.05)] transition-transform duration-300 ease-out-soft dark:bg-white/[0.14] dark:shadow-none',
          found < 0 && 'opacity-0', // value isn't one of the options (e.g. a custom mix): no selection shown
        )}
        style={{
          width: iconOnly ? w : `calc((100% - 8px) / ${options.length})`,
          transform: `translateX(${iconOnly ? idx * (w ?? 0) : idx * 100}${iconOnly ? 'px' : '%'})`,
        }}
      />
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={o.label}
            title={o.label}
            onClick={() => onChange(o.value)}
            className={cn(
              'relative z-[1] inline-flex h-8 items-center justify-center gap-1.5 rounded-full text-[13px] font-semibold transition-colors',
              iconOnly ? 'w-9' : 'px-3',
              active ? 'text-primary dark:text-fg' : 'text-muted hover:text-fg',
            )}
          >
            {o.icon && <o.icon size={16} strokeWidth={2.1} aria-hidden />}
            {!iconOnly && o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Round selection check used on photo tiles and list rows. */
export function SelectCheck({ checked, className, onDark }: { checked: boolean; className?: string; onDark?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-[22px] items-center justify-center rounded-full transition-all duration-200',
        checked
          ? 'bg-primary text-white shadow-[0_0_0_2px_#fff]'
          : onDark
            ? 'bg-black/15 shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.95)] backdrop-blur-sm'
            : 'bg-surface shadow-[inset_0_0_0_1.5px_var(--subtle)]',
        className,
      )}
    >
      {checked && <Check size={13} strokeWidth={3.2} />}
    </span>
  );
}

export function SectionTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h2 className={cn('text-[15px] font-bold tracking-[-0.01em] text-fg', className)}>{children}</h2>;
}
