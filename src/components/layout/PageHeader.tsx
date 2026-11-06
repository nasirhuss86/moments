import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useGalleryLayout, usePreferences } from '../../stores/preferences';
import { cn } from '../../utils/format';
import { GALLERY_LAYOUTS, GALLERY_LAYOUT_ORDER } from '../gallery/layouts/registry';
import { Menu } from '../ui/Menu';

export function PageHeader({
  title,
  subtitle,
  actions,
  leading,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  leading?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn('flex items-end justify-between gap-4', className)}>
      <div className="flex min-w-0 items-center gap-3">
        {leading}
        <div className="min-w-0">
          <h1 className="truncate text-[28px] font-extrabold leading-[1.1] tracking-[-0.035em] text-fg lg:text-[34px]">{title}</h1>
          {subtitle && <p className="mt-1.5 truncate text-[14px] font-medium text-muted lg:text-[15px]">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}

/**
 * Quick gallery layout switcher. Reads and writes the same account preference
 * as Settings → Appearance → Gallery layout.
 */
export function LayoutSwitcher({ className, compact }: { className?: string; compact?: boolean }) {
  const layout = useGalleryLayout();
  const setLayout = usePreferences((s) => s.setGalleryLayout);
  const current = GALLERY_LAYOUTS[layout];

  return (
    <Menu
      width={230}
      title="Gallery layout"
      items={GALLERY_LAYOUT_ORDER.map((id) => ({
        label: GALLERY_LAYOUTS[id].name,
        icon: GALLERY_LAYOUTS[id].icon,
        checked: id === layout,
        onSelect: () => setLayout(id),
      }))}
      trigger={(p) => (
        <button
          type="button"
          {...p}
          aria-label={`Gallery layout: ${current.name}`}
          title="Gallery layout"
          className={cn(
            'glass font-semibold',
            compact ? 'size-9 !gap-0' : 'h-9 gap-1.5 pl-3 pr-2.5 text-[13px] lg:h-10 lg:pl-3.5 lg:pr-3 lg:text-sm',
            className,
          )}
        >
          <current.icon size={16} strokeWidth={2.1} className="text-primary" aria-hidden />
          {!compact && (
            <>
              {current.name}
              <ChevronDown size={14} strokeWidth={2.4} className="text-muted" aria-hidden />
            </>
          )}
        </button>
      )}
    />
  );
}
