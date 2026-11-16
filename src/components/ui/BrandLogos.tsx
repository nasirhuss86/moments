/**
 * Logos of the cloud services Moments connects to, drawn inline (no remote images). They follow the
 * same `{ size, className }` shape as the app icons, so they work anywhere an icon does.
 */
interface LogoProps { size?: number; className?: string }

export function GoogleDriveLogo({ size = 24, className }: LogoProps) {
  return (
    <svg viewBox="0 0 87.3 78" width={size} height={size} className={className} aria-hidden>
      <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da" />
      <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47" />
      <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335" />
      <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d" />
      <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc" />
      <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00" />
    </svg>
  );
}

export function DropboxLogo({ size = 24, className }: LogoProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={className} aria-hidden>
      <path fill="#0061ff" d="M6 1.807 0 5.629l6 3.822 6.001-3.822L6 1.807zM18 1.807l-6 3.822 6 3.822 6-3.822-6-3.822zM0 13.274l6 3.822 6.001-3.822L6 9.452l-6 3.822zM18 9.452l-6 3.822 6 3.822 6-3.822-6-3.822zM6 18.371l6.001 3.822 6-3.822-6-3.822L6 18.371z" />
    </svg>
  );
}

export function OneDriveLogo({ size = 24, className }: LogoProps) {
  return (
    <svg viewBox="0 0 32 22" width={size} height={size} className={className} aria-hidden>
      <path fill="#0364b8" d="M12.2 6.3a8.3 8.3 0 0 1 14.5 2.9 6 6 0 0 0-6.5 1.3L12.2 6.3Z" />
      <path fill="#0078d4" d="M12.2 6.3 20.2 10.5 14.7 13.8 8 9.9a8.4 8.4 0 0 1 4.2-3.6Z" />
      <path fill="#1490df" d="M8 9.9 14.7 13.8 8.5 21.2H6.4A6.4 6.4 0 0 1 8 9.9Z" />
      <path fill="#28a8ea" d="M20.2 10.5a6 6 0 0 1 6.5-1.3A5.9 5.9 0 0 1 26 21.2H8.5l6.2-7.4 5.5-3.3Z" />
    </svg>
  );
}

export const PROVIDER_LOGOS = { google: GoogleDriveLogo, dropbox: DropboxLogo, onedrive: OneDriveLogo } as const;
