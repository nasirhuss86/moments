import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../utils/format';

export type ButtonVariant = 'glass' | 'primary' | 'active' | 'danger' | 'dark' | 'ghost';
type Size = 'sm' | 'md' | 'lg';

const variantClass: Record<ButtonVariant, string> = {
  glass: 'glass',
  primary: 'glass glass-primary',
  active: 'glass glass-active',
  danger: 'glass glass-danger',
  dark: 'glass glass-dark',
  ghost: 'ghost text-fg',
};

const sizeClass: Record<Size, string> = {
  sm: 'h-8 px-3.5 text-[13px] gap-1.5',
  md: 'h-10 px-[18px] text-sm gap-2',
  lg: 'h-12 px-6 text-[15px] gap-2',
};

const iconSize: Record<Size, number> = { sm: 15, md: 17, lg: 18 };

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: Size;
  icon?: LucideIcon;
  iconRight?: LucideIcon;
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'glass', size = 'md', icon: Icon, iconRight: IconRight, className, children, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(variantClass[variant], sizeClass[size], 'font-semibold tracking-[-0.01em]', className)}
      {...rest}
    >
      {Icon && <Icon size={iconSize[size]} strokeWidth={2.1} aria-hidden />}
      {children}
      {IconRight && <IconRight size={iconSize[size] - 1} strokeWidth={2.1} aria-hidden />}
    </button>
  );
});

type IconSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
const circle: Record<IconSize, string> = {
  xs: 'size-7',
  sm: 'size-8',
  md: 'size-10',
  lg: 'size-11',
  xl: 'size-14',
};
const glyph: Record<IconSize, number> = { xs: 14, sm: 16, md: 19, lg: 20, xl: 24 };

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon;
  label: string;
  variant?: ButtonVariant;
  size?: IconSize;
  iconClassName?: string;
  fill?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon: Icon, label, variant = 'glass', size = 'md', className, iconClassName, fill, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn(variantClass[variant], circle[size], 'shrink-0 !gap-0 !p-0', className)}
      {...rest}
    >
      <Icon
        size={glyph[size]}
        strokeWidth={size === 'xl' ? 2.4 : 2}
        className={iconClassName}
        fill={fill ? 'currentColor' : 'none'}
        aria-hidden
      />
    </button>
  );
});
