import { useState, type CSSProperties } from 'react';
import { Lock, Play, ArrowDown, Check } from 'lucide-react';
import { Scene } from './Scene';
import { useScrollProgress } from './scroll';
import { Media } from './Media';

/*
 * Spaceship-style "benefits" stage: one sticky, full-screen stage holding four
 * stacked scenes. Scrolling through the tall wrapper switches the active scene,
 * which crossfades in (photo slowly settles, copy rises and scales into place).
 */
type Art = 'frames' | 'dial' | 'wave' | 'link';
const SCENES: { id: string; tone: string; tone2: string; title: string; body: string; art: Art }[] = [
  {
    id: 'sealed',
    tone: '#5b4cff',
    tone2: '#1f3dff',
    title: 'Sealed before it leaves your hands',
    body: 'Every photo gets its own AES-256 key, made in your browser. Our servers only ever hold ciphertext, so not even we can look.',
    art: 'frames',
  },
  {
    id: 'vault',
    tone: '#e0123a',
    tone2: '#2a12ff',
    title: 'A vault inside the vault',
    body: 'A second key that only your password opens. It lives in memory, locks itself when you step away, and no API key can reach it.',
    art: 'dial',
  },
  {
    id: 'pull',
    tone: '#0fbfae',
    tone2: '#1b4dff',
    title: 'Pull it in from anywhere',
    body: 'Paste a link to a video, a song or a file. It’s fetched at full quality, encrypted and filed straight into your library.',
    art: 'wave',
  },
  {
    id: 'share',
    tone: '#ff8a00',
    tone2: '#ff2d6f',
    title: 'Share it. Keep the key.',
    body: 'Links carry their key after the #, which browsers never send to a server. Add a password, an expiry, or switch off downloads.',
    art: 'link',
  },
];

export function Benefits() {
  const [active, setActive] = useState(0);
  const ref = useScrollProgress<HTMLElement>((p) => {
    const i = Math.min(SCENES.length - 1, Math.floor(p * SCENES.length * 0.999));
    setActive((prev) => (prev === i ? prev : i));
  }, { vars: false });

  return (
    <section ref={ref} id="story" className="lp-benefits" style={{ '--n': SCENES.length } as CSSProperties}>
      <div className="lp-benefits-holder">
        {SCENES.map((s, i) => (
          <div
            key={s.id}
            className="lp-benefit"
            data-active={i === active || undefined}
            aria-hidden={i !== active}
            style={{ '--tone': s.tone, '--tone2': s.tone2 } as CSSProperties}
          >
            <div className="lp-benefit-light" aria-hidden />
            <Media
              name={`chapter-${s.id}`}
              className="lp-benefit-media"
              fallback={
                <div className="lp-benefit-art" aria-hidden>
                  {s.art === 'frames' && <FramesArt />}
                  {s.art === 'dial' && <DialArt />}
                  {s.art === 'wave' && <WaveArt />}
                  {s.art === 'link' && <LinkArt />}
                </div>
              }
            />
            <div className="lp-benefit-shade" aria-hidden />
            <div className="lp-benefit-content">
              <h2 className="lp-t56">{s.title}</h2>
              <p className="lp-b22">{s.body}</p>
            </div>
          </div>
        ))}
        <div className="lp-benefit-dots" aria-hidden>
          {SCENES.map((s, i) => (
            <span key={s.id} data-on={i === active || undefined} />
          ))}
        </div>
      </div>
    </section>
  );
}

function FramesArt() {
  return (
    <div className="lp-art-frames">
      <div className="lp-frame lp-frame-1">
        <Scene kind="sea" seed={4} />
      </div>
      <div className="lp-frame lp-frame-2">
        <Scene kind="aurora" seed={7} />
      </div>
      <div className="lp-frame lp-frame-3">
        <Scene kind="dusk" seed={2} />
      </div>
      <div className="lp-frame-lock">
        <Lock size={22} strokeWidth={2.2} />
      </div>
    </div>
  );
}

function DialArt() {
  const ticks = Array.from({ length: 60 }, (_, i) => i);
  return (
    <svg className="lp-art-dial" viewBox="0 0 400 400">
      <defs>
        <radialGradient id="lp-dial-core" cx=".5" cy=".45" r=".6">
          <stop offset="0" stopColor="#2a0a14" />
          <stop offset="1" stopColor="#07070b" />
        </radialGradient>
      </defs>
      <circle cx="200" cy="200" r="190" fill="none" stroke="rgba(255,255,255,.08)" />
      <g className="lp-dial-outer">
        {ticks.map((i) => (
          <line key={i} x1="200" y1="18" x2="200" y2={i % 5 ? 28 : 40} stroke={i % 5 ? 'rgba(255,255,255,.25)' : 'rgba(255,255,255,.7)'} strokeWidth={i % 5 ? 1 : 2} transform={`rotate(${i * 6} 200 200)`} />
        ))}
      </g>
      <g className="lp-dial-mid">
        <circle cx="200" cy="200" r="140" fill="none" stroke="var(--tone)" strokeWidth="2" strokeDasharray="2 10" opacity=".9" />
        <circle cx="200" cy="200" r="122" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="14" strokeDasharray="60 18" />
      </g>
      <circle cx="200" cy="200" r="98" fill="url(#lp-dial-core)" stroke="rgba(255,255,255,.14)" />
      <g className="lp-dial-inner">
        <circle cx="200" cy="200" r="84" fill="none" stroke="var(--tone)" strokeWidth="1.5" strokeDasharray="120 40" />
      </g>
      <path d="M200 168 a18 18 0 0 1 10 33 l7 33 h-34 l7 -33 a18 18 0 0 1 10 -33 z" fill="var(--tone)" className="lp-dial-keyhole" />
    </svg>
  );
}

function WaveArt() {
  return (
    <div className="lp-art-wave">
      <div className="lp-pill lp-mono">
        <Play size={14} fill="currentColor" /> youtube.com/watch?v=…
      </div>
      <div className="lp-bars">
        {Array.from({ length: 36 }, (_, i) => (
          <span key={i} style={{ '--d': `${(i * 137) % 900}ms`, '--h': `${30 + ((i * 53) % 70)}%` } as CSSProperties} />
        ))}
      </div>
      <ArrowDown className="lp-wave-arrow" size={18} />
      <div className="lp-file-chip">
        <span className="lp-file-icon lp-mono">MP3</span>
        <span>
          <b>sunset-drive.mp3</b>
          <small className="lp-mono">320 kbps · sealed</small>
        </span>
        <Check size={16} className="lp-ok" />
      </div>
    </div>
  );
}

function LinkArt() {
  const host = typeof window === 'undefined' ? 'moments' : window.location.host;
  return (
    <div className="lp-art-link">
      <div className="lp-url lp-mono">
        <span className="lp-url-path">
          {host}/s/aZ3kQ9
        </span>
        <span className="lp-url-hash">#k=Q2x8vM1…</span>
      </div>
      <div className="lp-url-notes">
        <span className="lp-mono">
          <i /> server sees this
        </span>
        <span className="lp-mono lp-url-note-key">
          <i /> stays in the browser
        </span>
      </div>
    </div>
  );
}
