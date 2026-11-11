import { prefersReducedMotion } from './scroll';

/**
 * Sites a pasted link can come from (Moments downloads links with yt-dlp).
 * Logos: Reicon brand set (MIT), see public/landing/brands/NOTICE.txt. They're
 * trademarks of their owners and are shown only to say where links can come from.
 */
export const BRANDS = [
  { key: 'youtube', name: 'YouTube', hosts: ['youtube.com', 'youtu.be'] },
  { key: 'instagram', name: 'Instagram', hosts: ['instagram.com'] },
  { key: 'tiktok', name: 'TikTok', hosts: ['tiktok.com'] },
  { key: 'x', name: 'X', hosts: ['x.com', 'twitter.com'] },
  { key: 'vimeo', name: 'Vimeo', hosts: ['vimeo.com'] },
  { key: 'soundcloud', name: 'SoundCloud', hosts: ['soundcloud.com'] },
  { key: 'reddit', name: 'Reddit', hosts: ['reddit.com', 'redd.it'] },
  { key: 'twitch', name: 'Twitch', hosts: ['twitch.tv'] },
  { key: 'facebook', name: 'Facebook', hosts: ['facebook.com', 'fb.watch'] },
  { key: 'pinterest', name: 'Pinterest', hosts: ['pinterest.com', 'pin.it'] },
] as const;

export type Brand = (typeof BRANDS)[number];

export const brandLogo = (b: Brand) => `/landing/brands/${b.key}.svg`;

/** Which brand a pasted URL belongs to, if any (works while the URL is still being typed). */
export function brandForUrl(raw: string): Brand | null {
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  let host = '';
  try {
    host = new URL(/^[a-z]+:\/\//.test(text) ? text : `https://${text}`).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^(www\.|m\.|music\.|mobile\.|vm\.|old\.)/, '');
  return BRANDS.find((b) => b.hosts.some((h) => host === h || host.endsWith(`.${h}`))) ?? null;
}

export function BrandLogo({ brand, size = 22, className }: { brand: Brand; size?: number; className?: string }) {
  return <img src={brandLogo(brand)} alt="" width={size} height={size} className={className} draggable={false} onContextMenu={(e) => e.preventDefault()} />;
}

/**
 * "Save from anywhere": the sites a link can come from, sliding past as a quiet
 * grey marquee; a logo takes its own colour when you point at it.
 */
export function BrandStrip() {
  const still = prefersReducedMotion();
  const row = (copy: number) => (
    <ul className="lp-brands-row" aria-hidden={copy > 0 || undefined}>
      {BRANDS.map((b) => (
        <li key={b.key}>
          <BrandLogo brand={b} size={22} />
          <span>{b.name}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <section className="lp-brands" aria-labelledby="lp-brands-title">
      <div className="lp-wrap lp-brands-head" data-reveal>
        <span className="lp-k18">Save from anywhere</span>
        <h2 id="lp-brands-title" className="lp-t32">
          Paste a link from YouTube, Instagram, TikTok and 1,000+ other sites. It lands in your library.
        </h2>
      </div>
      <div className="lp-brands-track" data-still={still || undefined}>
        {row(0)}
        {!still && row(1)}
      </div>
    </section>
  );
}
