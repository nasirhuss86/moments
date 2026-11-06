import { useId } from 'react';
import { cn } from '../../utils/format';

export function LogoMark({ className }: { className?: string }) {
  const uid = useId().replace(/:/g, '');
  const back = `mk-back-${uid}`;
  const front = `mk-front-${uid}`;
  return (
    <svg viewBox="0 0 40 28" className={className} aria-hidden>
      <defs>
        <linearGradient id={back} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#a69cff" />
          <stop offset="1" stopColor="#7a6cfb" />
        </linearGradient>
        <linearGradient id={front} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5b4bf8" />
          <stop offset="1" stopColor="#3b2ae2" />
        </linearGradient>
      </defs>
      <g strokeLinejoin="round" strokeWidth="3">
        <polygon points="25.5,6.5 38,26 13,26" fill={`url(#${back})`} stroke={`url(#${back})`} />
        <polygon points="14.5,3 27.5,26 1.5,26" fill={`url(#${front})`} stroke={`url(#${front})`} />
      </g>
      <polygon points="14.5,3.2 18.6,10.5 16.4,9.4 14.5,11 12.6,9.4 10.4,10.5" fill="#fff" fillOpacity=".92" />
    </svg>
  );
}

export function Logo({ stacked, center, className }: { stacked?: boolean; center?: boolean; className?: string }) {
  return (
    <div className={cn('flex select-none', stacked ? cn('flex-col gap-2.5', center ? 'items-center' : 'items-start') : 'items-center gap-2.5', className)}>
      <LogoMark className={stacked ? 'h-[34px] w-[48px]' : 'h-[21px] w-[30px]'} />
      <span className={cn('font-bold tracking-[-0.02em] text-fg', stacked ? 'text-[21px] leading-none' : 'text-[17px]')}>
        Moments
      </span>
    </div>
  );
}
