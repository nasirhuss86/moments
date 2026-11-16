import { useState } from 'react';
import type { AppIcon } from './icons';
import { DropboxLogo, GoogleDriveLogo, OneDriveLogo } from './BrandLogos';
import { cn } from '../../utils/format';

/**
 * Crisp logos for the sites automations download from. Well-known services are drawn as vectors;
 * anything else uses the site's own high-resolution touch icon (180px), then its favicon, then the
 * fallback icon. Logos are never fetched through a third-party favicon service, so no one else learns
 * which sites you download from.
 */
type Logo = (p: { size: number }) => React.ReactElement;

const YouTube: Logo = ({ size }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
    <path fill="#FF0000" d="M23.5 6.19a3.02 3.02 0 0 0-2.12-2.14C19.5 3.55 12 3.55 12 3.55s-7.5 0-9.38.5A3.02 3.02 0 0 0 .5 6.19C0 8.07 0 12 0 12s0 3.93.5 5.81a3.02 3.02 0 0 0 2.12 2.14c1.87.5 9.38.5 9.38.5s7.5 0 9.38-.5a3.02 3.02 0 0 0 2.12-2.14C24 15.93 24 12 24 12s0-3.93-.5-5.81Z" />
    <path fill="#fff" d="M9.55 15.57V8.43L15.82 12l-6.27 3.57Z" />
  </svg>
);

const YouTubeMusic: Logo = ({ size }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
    <circle cx="12" cy="12" r="12" fill="#FF0000" />
    <circle cx="12" cy="12" r="6.6" fill="none" stroke="#fff" strokeWidth="1.25" />
    <path fill="#fff" d="M10 8.9v6.2l5.3-3.1L10 8.9Z" />
  </svg>
);

const Instagram: Logo = ({ size }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
    <defs>
      <radialGradient id="ig-grad" cx="0.3" cy="1.07" r="1.3">
        <stop offset="0" stopColor="#fdf497" /><stop offset="0.05" stopColor="#fdf497" /><stop offset="0.45" stopColor="#fd5949" /><stop offset="0.6" stopColor="#d6249f" /><stop offset="0.9" stopColor="#285AEB" />
      </radialGradient>
    </defs>
    <rect width="24" height="24" rx="6" fill="url(#ig-grad)" />
    <rect x="5" y="5" width="14" height="14" rx="4.2" fill="none" stroke="#fff" strokeWidth="1.8" />
    <circle cx="12" cy="12" r="3.4" fill="none" stroke="#fff" strokeWidth="1.8" />
    <circle cx="16.4" cy="7.6" r="1.05" fill="#fff" />
  </svg>
);

const TIKTOK = 'M12.53.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07Z';
const TikTok: Logo = ({ size }) => (
  <svg viewBox="-1 -1 26 26" width={size} height={size} aria-hidden>
    <path d={TIKTOK} fill="#25F4EE" transform="translate(-0.7 -0.7)" />
    <path d={TIKTOK} fill="#FE2C55" transform="translate(0.7 0.7)" />
    <path d={TIKTOK} fill="#000" />
  </svg>
);

const X: Logo = ({ size }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
    <path fill="#000" d="M18.9 1.15h3.68l-8.04 9.19L24 22.85h-7.41l-5.8-7.58-6.64 7.58H.47l8.6-9.83L0 1.15h7.59l5.24 6.93Zm-1.29 19.5h2.04L6.49 3.24H4.3Z" />
  </svg>
);

const Facebook: Logo = ({ size }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
    <circle cx="12" cy="12" r="12" fill="#0866FF" />
    <path fill="#fff" d="M16.67 15.47 17.2 12h-3.33V9.75c0-.95.47-1.88 1.95-1.88h1.51V4.92s-1.37-.23-2.68-.23c-2.74 0-4.53 1.66-4.53 4.66V12H7.08v3.47h3.04V24a12 12 0 0 0 3.75 0v-8.53h2.8Z" />
  </svg>
);

const Vimeo: Logo = ({ size }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
    <path fill="#1AB7EA" d="M23.98 6.42c-.11 2.34-1.74 5.54-4.9 9.61-3.27 4.25-6.02 6.37-8.29 6.37-1.4 0-2.58-1.3-3.55-3.88L5.32 11.4C4.6 8.82 3.83 7.52 3 7.52c-.18 0-.8.38-1.88 1.13L0 7.2c1.18-1.04 2.35-2.08 3.5-3.13C5.08 2.7 6.27 1.98 7.06 1.91c1.86-.18 3.01 1.1 3.44 3.84.47 2.95.79 4.79.97 5.5.54 2.46 1.13 3.68 1.78 3.68.5 0 1.25-.8 2.26-2.39 1-1.59 1.54-2.8 1.61-3.63.15-1.37-.39-2.06-1.61-2.06-.57 0-1.17.12-1.78.39 1.19-3.87 3.44-5.76 6.76-5.64 2.48.06 3.63 1.67 3.5 4.8Z" />
  </svg>
);

const Reddit: Logo = ({ size }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
    <circle cx="12" cy="12" r="12" fill="#FF4500" />
    <ellipse cx="12" cy="13.6" rx="6.3" ry="4.4" fill="#fff" />
    <circle cx="17.8" cy="10.6" r="1.5" fill="#fff" /><circle cx="6.2" cy="10.6" r="1.5" fill="#fff" />
    <circle cx="9.6" cy="13" r="1.05" fill="#FF4500" /><circle cx="14.4" cy="13" r="1.05" fill="#FF4500" />
    <path d="M9.4 15.4c1.4 1 3.8 1 5.2 0" stroke="#FF4500" strokeWidth=".8" fill="none" strokeLinecap="round" />
    <path d="M12 9.2 13 5.2l3 .7" stroke="#fff" strokeWidth=".9" fill="none" strokeLinecap="round" /><circle cx="16.6" cy="6" r="1.1" fill="#fff" />
  </svg>
);

const SoundCloud: Logo = ({ size }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
    <rect width="24" height="24" rx="6" fill="#FF5500" />
    <path fill="#fff" d="M10.5 8.4c.6-.3 1.3-.5 2-.5 2.5 0 4.6 1.9 4.8 4.4.3-.1.6-.2 1-.2 1.5 0 2.7 1.2 2.7 2.7S19.8 17.5 18.3 17.5H10.5Z" />
    <path stroke="#fff" strokeWidth="1" strokeLinecap="round" d="M9.2 10v7.5M7.9 11v6.5M6.6 11.5v6M5.3 12.5v5M4 13.6v3" />
  </svg>
);

const Twitch: Logo = ({ size }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
    <path fill="#9146FF" d="M11.57 4.71h1.72v5.15h-1.72Zm4.72 0H18v5.15h-1.71ZM6 0 1.71 4.29v15.42h5.15V24l4.28-4.29h3.43L22.29 12V0Zm14.57 11.14-3.43 3.43h-3.43l-3 3v-3H6.86V1.71h13.71Z" />
  </svg>
);

const Spotify: Logo = ({ size }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
    <circle cx="12" cy="12" r="12" fill="#1DB954" />
    <path d="M6.2 8.9c3.9-1.2 8.4-.8 11.7 1.1M6.8 12.2c3.3-1 6.9-.6 9.7 1M7.4 15.3c2.7-.8 5.5-.5 7.7.8" stroke="#000" strokeWidth="1.7" fill="none" strokeLinecap="round" />
  </svg>
);

const brand = (Component: (p: { size?: number }) => React.ReactElement): Logo => ({ size }) => <Component size={size} />;

/** host suffix → logo. More specific hosts first (music.youtube.com before youtube.com). */
const LOGOS: [string[], Logo][] = [
  [['music.youtube.com'], YouTubeMusic],
  [['youtube.com', 'youtu.be', 'youtube-nocookie.com'], YouTube],
  [['instagram.com'], Instagram],
  [['tiktok.com'], TikTok],
  [['x.com', 'twitter.com'], X],
  [['facebook.com', 'fb.watch'], Facebook],
  [['vimeo.com'], Vimeo],
  [['reddit.com', 'redd.it'], Reddit],
  [['soundcloud.com'], SoundCloud],
  [['twitch.tv'], Twitch],
  [['spotify.com'], Spotify],
  [['drive.google.com', 'docs.google.com'], brand(GoogleDriveLogo)],
  [['dropbox.com', 'dropboxusercontent.com'], brand(DropboxLogo)],
  [['onedrive.live.com', '1drv.ms', 'sharepoint.com'], brand(OneDriveLogo)],
];

function parse(sourceUrl: string): URL | null {
  try {
    const url = new URL(sourceUrl);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch { return null; }
}

function knownLogo(sourceUrl: string): Logo | null {
  const host = parse(sourceUrl)?.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if (!host) return null;
  return LOGOS.find(([hosts]) => hosts.some((h) => host === h || host.endsWith(`.${h}`)))?.[1] ?? null;
}

/** A source's logo on a white tile: vector for known sites, the site's high-res icon otherwise. */
export function SiteLogo({ sourceUrl, fallback: Fallback, size = 40, className }: { sourceUrl: string; fallback: AppIcon; size?: number; className?: string }) {
  const url = parse(sourceUrl);
  const known = knownLogo(sourceUrl);
  const candidates = url && !known ? [new URL('/apple-touch-icon.png', url.origin).toString(), new URL('/favicon.ico', url.origin).toString()] : [];
  const [attempt, setAttempt] = useState(0);
  const radius = Math.round(size * 0.32);
  return (
    <span className={cn('relative flex shrink-0 items-center justify-center overflow-hidden bg-white shadow-[0_1px_3px_rgb(0_0_0/0.14),inset_0_0_0_1px_rgb(0_0_0/0.06)]', className)} style={{ width: size, height: size, borderRadius: radius }}>
      {known ? known({ size: Math.round(size * 0.58) })
        : attempt < candidates.length ? (
          <img
            src={candidates[attempt]}
            alt=""
            aria-hidden
            width={size}
            height={size}
            className="size-full object-contain p-[18%]"
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setAttempt((a) => a + 1)}
          />
        ) : <span className="flex size-full items-center justify-center bg-primary-soft text-primary"><Fallback size={Math.round(size * 0.48)} aria-hidden /></span>}
    </span>
  );
}
