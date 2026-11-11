import { useId } from 'react';

/** Procedural "photos" for the landing page — no stock imagery, every scene is drawn in SVG. */
export type SceneKind = 'dusk' | 'sea' | 'aurora' | 'city' | 'dunes' | 'pines' | 'bloom';
export const SCENE_KINDS: SceneKind[] = ['dusk', 'sea', 'aurora', 'city', 'dunes', 'pines', 'bloom'];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function Scene({ kind, seed = 1, className }: { kind: SceneKind; seed?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  const r = rng(seed * 9973 + kind.length * 131);
  const g = (n: string) => `${n}-${id}`;

  return (
    <svg viewBox="0 0 120 90" preserveAspectRatio="xMidYMid slice" className={className} aria-hidden>
      {kind === 'dusk' && (
        <>
          <defs>
            <linearGradient id={g('s')} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#1d1450" />
              <stop offset=".55" stopColor="#c8507a" />
              <stop offset="1" stopColor="#ffc38a" />
            </linearGradient>
          </defs>
          <rect width="120" height="90" fill={`url(#${g('s')})`} />
          <circle cx={58 + r() * 30} cy="56" r="11" fill="#ffe6b8" />
          <polygon points="0,62 22,44 38,58 58,38 80,60 98,46 120,58 120,90 0,90" fill="#3a2160" />
          <polygon points="0,74 18,62 40,72 66,56 92,74 120,64 120,90 0,90" fill="#1b1033" />
        </>
      )}
      {kind === 'sea' && (
        <>
          <defs>
            <linearGradient id={g('s')} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#0d2c52" />
              <stop offset=".7" stopColor="#e9906a" />
              <stop offset="1" stopColor="#ffd2a1" />
            </linearGradient>
            <linearGradient id={g('w')} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#1a4166" />
              <stop offset="1" stopColor="#06182b" />
            </linearGradient>
          </defs>
          <rect width="120" height="54" fill={`url(#${g('s')})`} />
          <circle cx="60" cy="54" r="10" fill="#fff0d0" />
          <rect y="54" width="120" height="36" fill={`url(#${g('w')})`} />
          {Array.from({ length: 9 }, (_, i) => (
            <rect key={i} x={60 - (14 - i) * (0.6 + r() * 0.5)} y={57 + i * 3.4} width={(14 - i) * (1.2 + r())} height="0.9" rx=".45" fill="#ffd9a6" opacity={0.75 - i * 0.07} />
          ))}
        </>
      )}
      {kind === 'aurora' && (
        <>
          <defs>
            <linearGradient id={g('s')} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#02040d" />
              <stop offset="1" stopColor="#0b2236" />
            </linearGradient>
            <linearGradient id={g('a')} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#38ffb4" stopOpacity="0" />
              <stop offset=".4" stopColor="#38ffb4" />
              <stop offset=".75" stopColor="#7a5cff" />
              <stop offset="1" stopColor="#7a5cff" stopOpacity="0" />
            </linearGradient>
            <filter id={g('b')} x="-20%" y="-50%" width="140%" height="200%">
              <feGaussianBlur stdDeviation="3" />
            </filter>
          </defs>
          <rect width="120" height="90" fill={`url(#${g('s')})`} />
          {Array.from({ length: 26 }, (_, i) => (
            <circle key={i} cx={r() * 120} cy={r() * 50} r={r() * 0.5 + 0.15} fill="#fff" opacity={0.4 + r() * 0.6} />
          ))}
          <path d="M-5,40 C20,10 45,48 70,22 S110,30 125,12" stroke={`url(#${g('a')})`} strokeWidth="9" fill="none" filter={`url(#${g('b')})`} opacity=".85" />
          <path d="M-5,48 C25,26 50,52 80,32 S115,40 125,26" stroke={`url(#${g('a')})`} strokeWidth="4" fill="none" filter={`url(#${g('b')})`} opacity=".6" />
          <polygon points="0,70 16,58 30,66 48,52 64,66 84,56 104,68 120,60 120,90 0,90" fill="#010208" />
        </>
      )}
      {kind === 'city' && (
        <>
          <defs>
            <linearGradient id={g('s')} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#0a0820" />
              <stop offset="1" stopColor="#4a1f6e" />
            </linearGradient>
          </defs>
          <rect width="120" height="90" fill={`url(#${g('s')})`} />
          <circle cx="92" cy="20" r="6" fill="#ffe9c2" opacity=".9" />
          {Array.from({ length: 12 }, (_, i) => {
            const w = 8 + r() * 6;
            const h = 26 + r() * 44;
            const x = i * 10.5 - 4;
            return (
              <g key={i}>
                <rect x={x} y={90 - h} width={w} height={h} fill={i % 2 ? '#08061a' : '#0f0b26'} />
                {Array.from({ length: Math.floor(h / 6) }, (_, j) =>
                  r() > 0.55 ? <rect key={j} x={x + 2 + (r() > 0.5 ? 3 : 0)} y={90 - h + 3 + j * 6} width="1.8" height="2" fill="#ffcf6b" opacity={0.5 + r() * 0.5} /> : null,
                )}
              </g>
            );
          })}
        </>
      )}
      {kind === 'dunes' && (
        <>
          <defs>
            <linearGradient id={g('s')} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#ffd9a3" />
              <stop offset="1" stopColor="#f08a5d" />
            </linearGradient>
          </defs>
          <rect width="120" height="90" fill={`url(#${g('s')})`} />
          <circle cx={30 + r() * 20} cy="26" r="8" fill="#fff4dc" opacity=".9" />
          <path d="M0,58 C30,40 50,64 80,50 S110,48 120,52 L120,90 L0,90 Z" fill="#d0683a" />
          <path d="M0,70 C24,56 52,78 86,62 S112,66 120,64 L120,90 L0,90 Z" fill="#9c4221" />
          <path d="M0,82 C30,70 64,88 120,76 L120,90 L0,90 Z" fill="#5e2614" />
        </>
      )}
      {kind === 'pines' && (
        <>
          <defs>
            <linearGradient id={g('s')} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#a8c7bd" />
              <stop offset="1" stopColor="#2c514b" />
            </linearGradient>
          </defs>
          <rect width="120" height="90" fill={`url(#${g('s')})`} />
          {[0, 1, 2].map((layer) =>
            Array.from({ length: 9 }, (_, i) => {
              const x = i * 14 + layer * 5 - 6 + r() * 4;
              const h = 30 + layer * 12 + r() * 10;
              const base = 70 + layer * 10;
              return <polygon key={`${layer}-${i}`} points={`${x},${base} ${x + 6},${base - h} ${x + 12},${base}`} fill={['#4f7a70', '#2a4a44', '#122824'][layer]} />;
            }),
          )}
          <rect y="84" width="120" height="6" fill="#0c1d1a" />
        </>
      )}
      {kind === 'bloom' && (
        <>
          <defs>
            <radialGradient id={g('s')} cx=".5" cy=".5" r=".7">
              <stop offset="0" stopColor="#3b0f2a" />
              <stop offset="1" stopColor="#0c0410" />
            </radialGradient>
            <radialGradient id={g('p')} cx=".5" cy=".5" r=".5">
              <stop offset="0" stopColor="#ffd1e0" />
              <stop offset="1" stopColor="#ff4f8b" />
            </radialGradient>
          </defs>
          <rect width="120" height="90" fill={`url(#${g('s')})`} />
          <g transform={`translate(${52 + r() * 16} 45)`}>
            {Array.from({ length: 10 }, (_, i) => (
              <ellipse key={i} rx="9" ry="22" fill={`url(#${g('p')})`} opacity=".85" transform={`rotate(${i * 36}) translate(0 -14)`} />
            ))}
            <circle r="7" fill="#ffc94d" />
          </g>
        </>
      )}
    </svg>
  );
}
