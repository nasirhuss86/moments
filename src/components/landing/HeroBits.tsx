import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Lock, LockOpen } from 'lucide-react';
import { prefersReducedMotion } from './scroll';
import { fileNameFor, loadLensItems, stillOf } from './lensMedia';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const rand = () => B64[(Math.random() * B64.length) | 0];
const cipherOf = (n: number) => Array.from({ length: n }, rand).join('');

/** Headline that decrypts into place: each letter resolves left to right out of random glyphs. */
export function DecryptText({ text, delay = 250, duration = 900 }: { text: string; delay?: number; duration?: number }) {
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? text : scramble(text, 0)));
  useEffect(() => {
    if (prefersReducedMotion()) return;
    const start = performance.now() + delay;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - start) / duration));
      setShown(scramble(text, p));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text, delay, duration]);
  return (
    <span aria-label={text}>
      <span aria-hidden>{shown}</span>
    </span>
  );
}

/** Letters before `p` of the way through are real; the rest are glyphs (spaces stay spaces). */
function scramble(text: string, p: number) {
  const solved = Math.floor(p * text.length);
  return [...text].map((ch, i) => (i < solved || ch === ' ' ? ch : rand())).join('');
}

type Thumb = { src: string; name: string };
const CYCLE = 3600;
const PHASE_ENCRYPT = 1300;
const PHASE_SEALED = 2100;

/**
 * Bottom-of-hero strip: a real photo from the lens set seals itself on a loop.
 * The file name scrambles into ciphertext, the thumbnail pixelates and the lock closes.
 * Links to the in-browser demo further down.
 */
export function SealTicker() {
  const [thumbs, setThumbs] = useState<Thumb[]>([]);
  const [i, setI] = useState(0);
  const [phase, setPhase] = useState<'plain' | 'encrypting' | 'sealed'>('plain');
  const [text, setText] = useState('IMG_2041.HEIC');
  const self = useRef<HTMLAnchorElement>(null);
  const onScreen = useRef(true);

  // No re-renders while the strip is scrolled away.
  useEffect(() => {
    const el = self.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => (onScreen.current = e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    let live = true;
    void loadLensItems().then((list) => {
      if (live && list.length) setThumbs(list.map((it, n) => ({ src: stillOf(it), name: fileNameFor(it, n) })));
    });
    return () => {
      live = false;
    };
  }, []);

  const name = thumbs.length ? thumbs[i % thumbs.length].name : 'IMG_2041.HEIC';

  useEffect(() => {
    if (prefersReducedMotion()) {
      setPhase('sealed');
      setText(cipherOf(name.length));
      return;
    }
    const begin = performance.now();
    const cipher = cipherOf(name.length);
    const timer = window.setInterval(() => {
      if (!onScreen.current || document.hidden) return;
      const t = performance.now() - begin;
      if (t >= CYCLE) {
        setI((n) => n + 1);
        return;
      }
      if (t < PHASE_ENCRYPT) {
        setPhase('plain');
        setText(name);
      } else if (t < PHASE_SEALED) {
        // left-to-right: characters turn into ciphertext as the seal sweeps across
        const p = (t - PHASE_ENCRYPT) / (PHASE_SEALED - PHASE_ENCRYPT);
        const k = Math.floor(p * name.length);
        setPhase('encrypting');
        setText([...name].map((ch, n) => (n < k ? rand() : ch)).join(''));
      } else {
        // sealed: the ciphertext keeps shimmering a little
        setPhase('sealed');
        setText([...cipher].map((ch) => (Math.random() < 0.18 ? rand() : ch)).join(''));
      }
    }, 70);
    return () => window.clearInterval(timer);
  }, [i, name]);

  const thumb = thumbs.length ? thumbs[i % thumbs.length].src : null;

  return (
    <a ref={self} href="#try" className="lp-ticker lp-rise" data-phase={phase} style={{ animationDelay: '640ms' }} aria-label="Try the encryption in your browser">
      <span className="lp-ticker-thumb" aria-hidden>
        {thumb ? (
          <>
            <img key={thumb} src={thumb} alt="" draggable={false} />
            <img src={thumb} alt="" draggable={false} className="lp-ticker-pixels" />
          </>
        ) : (
          <span className="lp-ticker-swatch" />
        )}
        <span className="lp-ticker-lock">{phase === 'sealed' ? <Lock size={14} /> : <LockOpen size={14} />}</span>
      </span>
      <span className="lp-ticker-file lp-mono" aria-hidden>
        {text}
      </span>
      <span className="lp-ticker-state" aria-hidden>
        {phase === 'plain' ? 'On your device' : phase === 'encrypting' ? 'Encrypting…' : 'Sealed · AES-256'}
      </span>
      <span className="lp-ticker-cta">
        Try it <ArrowRight size={16} />
      </span>
    </a>
  );
}
