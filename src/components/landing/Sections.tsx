import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ChevronDown,
  Code2,
  Copy,
  FileText,
  Film,
  Globe2,
  Heart,
  Image as ImageIcon,
  MapPin,
  Pause,
  Play,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { SealDemo } from './SealDemo';
import { Journey } from './Journey';
import { Media } from './Media';
import { prefersReducedMotion, useScrollProgress } from './scroll';

const TextLink = ({ to, children }: { to: string; children: ReactNode }) =>
  to.startsWith('#') ? (
    <a href={to} className="lp-link">
      {children} <ArrowRight size={17} />
    </a>
  ) : (
    <Link to={to} className="lp-link">
      {children} <ArrowRight size={17} />
    </Link>
  );

/* ───────────── Product cards (Spaceship "hosting / VPS / email" block) ───────────── */

type Gloss = { a: string; b: string; shape: 'stack' | 'play' | 'pair' | 'keyhole' };
const PRODUCTS: { layout: 'wide' | 'half' | 'wide-rev'; kicker: string; title: string; body: string; cta: string; to: string; gloss: Gloss; slot: string; badge?: string }[] = [
  {
    layout: 'wide',
    kicker: 'Photos & albums',
    title: 'Every memory, in one place',
    body: 'Shared albums with comments, places on a map, favourites and search, all decrypted only on your screen.',
    cta: 'Start your library',
    to: '/signup',
    gloss: { a: '#8a7bff', b: '#2b47ff', shape: 'stack' },
    slot: 'albums',
  },
  {
    layout: 'half',
    kicker: 'Automations',
    title: 'Downloads that just land',
    body: 'Paste a YouTube or file link. It’s fetched at full quality, encrypted and filed for you.',
    cta: 'See how',
    to: '#story',
    gloss: { a: '#36f0a0', b: '#0f8f86', shape: 'play' },
    slot: 'automations',
  },
  {
    layout: 'half',
    kicker: 'Sharing',
    title: 'Share it, keep the key',
    body: 'Links with passwords, expiry dates and download controls. The key never reaches our servers.',
    cta: 'See how',
    to: '#faq',
    gloss: { a: '#ffb547', b: '#ff5f3a', shape: 'pair' },
    slot: 'sharing',
  },
  {
    layout: 'wide-rev',
    kicker: 'Secure Vault',
    badge: 'Rolling out',
    title: 'Passwords and papers, sealed twice',
    body: 'A second key that only your password opens. It lives in memory, locks itself, and no API key can reach it.',
    cta: 'Read the security model',
    to: '#security',
    gloss: { a: '#ff4d6d', b: '#7a1cff', shape: 'keyhole' },
    slot: 'vault',
  },
];

/**
 * Spaceship-style entrance: the panel slides up over the last pinned story scene as an
 * inset card and widens to (almost) full width as its top reaches the top of the screen.
 * The scroll position drives a scaleX on the panel's background layer only, so it's composited
 * (no layout or repaint of the cards while scrolling).
 */
export function Products() {
  const bgRef = useRef<HTMLDivElement>(null);
  const ref = useScrollProgress<HTMLElement>(
    () => {
      const el = ref.current;
      if (!el) return;
      const vh = window.innerHeight;
      const top = el.getBoundingClientRect().top;
      const grow = Math.min(1, Math.max(0, 1 - top / (vh * 0.9)));
      // From an inset card (side gap ≈ 4.5vw, 16–72px) to an 8px gap at full width.
      const vw = el.clientWidth;
      const inset = Math.min(72, Math.max(16, vw * 0.045));
      const scale = 1 - ((1 - grow) * (inset - 8) * 2) / Math.max(1, vw - 16);
      // Written straight onto the background layer: a CSS variable on the section would be
      // inherited by (and restyle) every card inside it on each scroll frame.
      const bg = bgRef.current;
      const next = `scaleX(${scale.toFixed(4)})`;
      if (bg && bg.style.transform !== next) bg.style.transform = next;
      // Cards fade and rise in with the scroll (and back out if you scroll up): fully in once
      // a card's top has travelled ~35% of the screen above the bottom edge.
      el.querySelectorAll<HTMLElement>('.lp-product').forEach((card) => {
        const ct = card.getBoundingClientRect().top;
        const k = Math.min(1, Math.max(0, (vh - ct) / (vh * 0.35)));
        const e = 1 - (1 - k) ** 3;
        const op = e.toFixed(3);
        const tf = `translateY(${((1 - e) * 80).toFixed(1)}px) scale(${(0.96 + e * 0.04).toFixed(4)})`;
        if (card.style.opacity !== op) card.style.opacity = op;
        if (card.style.transform !== tf) card.style.transform = tf;
      });
    },
    { enter: true, vars: false },
  );
  return (
    <section ref={ref} id="features" className="lp-products">
      <div ref={bgRef} className="lp-products-bg" aria-hidden />
      <header className="lp-split-head lp-products-head" data-reveal>
        <h2 className="lp-t88">All of it, sealed</h2>
        <p className="lp-b22">Photos, downloads, shared links and passwords, each sealed on your device before anything leaves it.</p>
      </header>
      <div className="lp-products-grid">
        {PRODUCTS.map((p) => (
          <article key={p.title} className={`lp-product lp-product-${p.layout}`} style={{ '--ga': p.gloss.a, '--gb': p.gloss.b } as CSSProperties}>
            <div className="lp-product-art" aria-hidden>
              {/* A full-bleed scene (card-<slot>.webp/.mp4) when one exists; otherwise the 3D icon on the gradient. */}
              <Media
                name={`card-${p.slot}`}
                className="lp-product-photo"
                fallback={<Media name={`icon-${p.slot}`} className="lp-product-icon" video={false} fallback={<GlossArt shape={p.gloss.shape} />} />}
              />
            </div>
            <div className="lp-product-copy">
              <p className="lp-k18">
                {p.kicker}
                {p.badge && <span className="lp-badge">{p.badge}</span>}
              </p>
              <h3 className="lp-t56">{p.title}</h3>
              <p className="lp-b22">{p.body}</p>
              <TextLink to={p.to}>{p.cta}</TextLink>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function GlossArt({ shape }: { shape: Gloss['shape'] }) {
  if (shape === 'stack')
    return (
      <div className="lp-g lp-g-stack">
        <i /> <i /> <i />
      </div>
    );
  if (shape === 'pair')
    return (
      <div className="lp-g lp-g-pair">
        <i /> <i />
      </div>
    );
  return (
    <div className={`lp-g lp-g-${shape}`}>
      <i /> <b />
    </div>
  );
}

/* ───────────── Auto-advancing steps (Spaceship "Unbox" block) ───────────── */

const STEPS = [
  { title: 'Drop', body: 'Photos, videos, HEIC and documents. Drag in a folder or a whole camera roll.' },
  { title: 'Seal', body: 'Your browser makes a new key for every file and wraps it with keys only your password can open.' },
  { title: 'Store', body: 'Only opaque, encrypted chunks are uploaded and replicated. File names travel encrypted too.' },
  { title: 'Relive', body: 'Albums, places, favourites and search, all decrypted on your screen and nowhere else.' },
];
const STEP_MS = 4800;

export function Unbox() {
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(() => !prefersReducedMotion());

  useEffect(() => {
    if (!playing) return;
    const t = window.setTimeout(() => setActive((a) => (a + 1) % STEPS.length), STEP_MS);
    return () => window.clearTimeout(t);
  }, [active, playing]);

  return (
    <section id="how" className="lp-wrap lp-block">
      <header className="lp-unbox-head" data-reveal>
        <h2 className="lp-t88">From camera roll to vault</h2>
        <p className="lp-b22">Moments encrypts on your device as part of every upload, so privacy isn’t a setting you have to remember.</p>
        <TextLink to="/signup">Create your library</TextLink>
      </header>
      <div className="lp-unbox" data-reveal>
        <div className="lp-unbox-steps">
          <div className="lp-unbox-dots" aria-hidden>
            {STEPS.map((s, i) => (
              <span key={s.title} data-on={i === active || undefined} style={{ '--ms': `${STEP_MS}ms` } as CSSProperties}>
                {i === active && playing && <i key={active} />}
              </span>
            ))}
          </div>
          <ol>
            {STEPS.map((s, i) => (
              <li key={s.title} data-on={i === active || undefined}>
                <button type="button" onClick={() => setActive(i)} className="lp-t32">
                  {s.title}
                </button>
                <p className="lp-b22">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
        <div className="lp-unbox-stage">
          <Journey step={active} />
          <button type="button" className="lp-round-btn" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause steps' : 'Play steps'}>
            {playing ? <Pause size={16} /> : <Play size={16} />}
          </button>
        </div>
      </div>
    </section>
  );
}

/* ───────────── Big showcase card (Spaceship "Meet your AI assistant" block) ───────────── */

export function TryIt() {
  return (
    <section id="try" className="lp-wrap lp-block">
      <header className="lp-split-head" data-reveal>
        <h2 className="lp-t88">See it encrypt, right here</h2>
        <p className="lp-b22">The same encryption Moments runs before every upload, running in this tab. Swap in your own photo; it never leaves your device.</p>
      </header>
      <SealDemo />
    </section>
  );
}

/* ───────────── Search demo (Spaceship "Access everything, instantly") ───────────── */

const QUERIES = [
  { q: 'sunset', rows: [['Photos', '128 matches'], ['Album', 'Summer on the coast'], ['Place', 'Lisbon, Portugal']] },
  { q: 'birthday', rows: [['Album', 'Birthday 2025'], ['Photos', '64 matches'], ['Video', 'candles.mp4']] },
  { q: 'passport', rows: [['Document', 'passport-scan.pdf'], ['Photos', '2 matches'], ['Album', 'Travel papers']] },
];

export function SearchShowcase() {
  const ref = useScrollProgress<HTMLElement>();
  const [qi, setQi] = useState(0);
  const [typed, setTyped] = useState('');

  useEffect(() => {
    if (prefersReducedMotion()) {
      setTyped(QUERIES[qi].q);
      return;
    }
    const word = QUERIES[qi].q;
    let i = 0;
    let t = 0;
    const type = () => {
      i += 1;
      setTyped(word.slice(0, i));
      if (i < word.length) t = window.setTimeout(type, 110);
      else t = window.setTimeout(() => setQi((n) => (n + 1) % QUERIES.length), 2600);
    };
    setTyped('');
    t = window.setTimeout(type, 500);
    return () => window.clearTimeout(t);
  }, [qi]);

  const done = typed === QUERIES[qi].q;
  return (
    <section ref={ref} className="lp-search-section">
      <div className="lp-search-sticky lp-wrap">
        <div className="lp-search-copy">
          <h2 className="lp-t88">Find any moment, instantly</h2>
          <p className="lp-b22">Search by name, album, place or date. Your library is decrypted and searched on your device, so the server never sees what you’re looking for.</p>
        </div>
        <div className="lp-search-demo" aria-hidden>
          <div className="lp-search-bar">
            <Search size={26} />
            <span>
              {typed}
              <i className="lp-caret" />
              {!typed && <em>Search your library</em>}
            </span>
          </div>
          <div className="lp-search-results" data-on={done || undefined}>
            {QUERIES[qi].rows.map(([kind, label], i) => (
              <div key={kind + label} style={{ '--i': i } as CSSProperties}>
                <span className="lp-search-ico">{kind === 'Place' ? <MapPin size={16} /> : kind === 'Document' ? <FileText size={16} /> : kind === 'Video' ? <Film size={16} /> : <ImageIcon size={16} />}</span>
                <b>{typed}</b>
                <span className="lp-search-label">– {label}</span>
                <span className="lp-search-kind">{kind}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ───────────── Security (Spaceship "Security as standard" sticky photo) ───────────── */

const MEASURES = [
  ['Password stays on your device', 'PBKDF2-SHA256 · 600k'],
  ['One key per memory', 'AES-256-GCM'],
  ['Names and places encrypted too', 'zero-knowledge'],
  ['Share keys live after the #', '/s/id#key'],
];

export function Security() {
  const ref = useScrollProgress<HTMLElement>();
  return (
    <section ref={ref} id="security" className="lp-security">
      <div className="lp-security-stage">
        <div className="lp-security-light" aria-hidden />
        <Media name="security" className="lp-security-media" fallback={<div className="lp-security-orb" aria-hidden />} />
        <div className="lp-wrap lp-security-copy">
          <h2 className="lp-t88">Private by design</h2>
          <p className="lp-b22">Build your library knowing your photos, documents and secrets are encrypted before they leave your hands, and readable only by you.</p>
          <a href="#faq" className="lp-pill">
            How it works
          </a>
          <ul className="lp-measures">
            {MEASURES.map(([t, m], i) => (
              <li key={t} style={{ '--i': i } as CSSProperties}>
                <ShieldCheck size={18} />
                <span>{t}</span>
                <small className="lp-mono">{m}</small>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/* ───────────── Key features grid (Spaceship "Take total control") ───────────── */

const KEY_FEATURES = [
  { icon: <MapPin />, slot: 'places', title: 'Places', body: 'See your photos on a map, from their own location data, decrypted on your screen.' },
  { icon: <Copy />, slot: 'duplicates', title: 'Duplicate finder', body: 'Spot repeated uploads across your library and clear them in one pass.' },
  { icon: <Heart />, slot: 'favourites', title: 'Favourites & recent', body: 'Keep the best close and jump back to whatever you added last.' },
  { icon: <Trash2 />, slot: 'trash', title: 'Trash with restore', body: 'Deleted something by mistake? Bring it back before it’s gone for good.' },
  { icon: <Code2 />, slot: 'api', title: 'Developer API', body: 'Scoped API keys and resumable chunked uploads for your own scripts.' },
  { icon: <Globe2 />, slot: 'publish', title: 'Publish on purpose', body: 'Choose a Creative Commons licence and publish to the Internet Archive.' },
];

export function KeyFeatures() {
  // The heading stays grey while the shrinking security card covers it, then
  // brightens to white as the card lifts away (card bottom 70% → 25% of the viewport).
  const ref = useScrollProgress<HTMLElement>(
    () => {
      const head = ref.current?.querySelector<HTMLElement>('.lp-split-head');
      const card = document.querySelector('.lp-security-stage');
      if (!head || !card) return;
      const vh = window.innerHeight;
      const cardBottom = card.getBoundingClientRect().bottom;
      const covered = head.getBoundingClientRect().top < cardBottom;
      const lit = covered ? 0 : (0.7 * vh - cardBottom) / (0.45 * vh);
      head.style.setProperty('--lit', String(Math.min(1, Math.max(0, lit))));
    },
    { enter: true },
  );
  return (
    <section ref={ref} className="lp-wrap lp-block lp-under-security">
      <header className="lp-split-head">
        <h2 className="lp-t88">Everything in your control</h2>
        <p className="lp-b22">Just some of the tools inside your library.</p>
      </header>
      <div className="lp-keyfeatures">
        {KEY_FEATURES.map((f, i) => (
          <div key={f.title} className="lp-keyfeature" data-reveal style={{ '--i': i % 2 } as CSSProperties}>
            <Media name={`feature-${f.slot}`} className="lp-feature-icon" video={false} fallback={<span className="lp-chrome">{f.icon}</span>} />
            <h3 className="lp-t26">{f.title}</h3>
            <p className="lp-b22 lp-b22-bright">{f.body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ───────────── FAQ ───────────── */

const FAQ: [string, string][] = [
  ['Can Moments see my photos?', 'No. Files, names, captions and locations are encrypted in your browser before upload, with keys only your password can unlock. Our servers store ciphertext they can’t read.'],
  ['What happens if I forget my password?', 'Your password is the only thing that unlocks your library, so we can’t reset it for you. Keep it somewhere safe, such as a password manager.'],
  ['How can a share link work without giving you the key?', 'The key sits after the # in the link. Browsers never send that part to a server, so only people you give the link to can decrypt what you shared.'],
  ['What is the Secure Vault?', 'A separate area for passwords, API keys and private documents, protected by a second key that only your password opens. It stays in memory and locks itself when you step away. It’s rolling out now.'],
  ['What can I upload?', 'Photos (including HEIC), videos and documents. Previews are generated on your device.'],
  ['Can I save videos from the web?', 'Yes. Paste a YouTube or direct file link and Moments fetches it at full quality, encrypts it and files it in your library. Only save content you have the right to keep.'],
];

export function Faq() {
  return (
    <section id="faq" className="lp-wrap lp-block">
      <h2 className="lp-t88" data-reveal>
        Frequently asked questions
      </h2>
      <div className="lp-faq" data-reveal>
        {FAQ.map(([q, a]) => (
          <details key={q}>
            <summary>
              {q}
              <ChevronDown size={20} />
            </summary>
            <p>{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
