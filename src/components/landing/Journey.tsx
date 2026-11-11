import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Lock, MousePointer2 } from 'lucide-react';
import { loadLensItems } from './lensMedia';
import { Scene } from './Scene';
import { prefersReducedMotion } from './scroll';

/**
 * "From camera roll to vault": one real photo travels through the four steps.
 *   0 Drop    – it falls into a drop zone, the rest of the camera roll fanned behind it
 *   1 Seal    – key rings close around it; it pixelates into ciphertext and a lock snaps on
 *   2 Store   – the sealed photo splits into chunks that fly into the server rack
 *   3 Relive  – it comes back, decrypts (ciphertext → pixels → photo) and an album fans out
 * Everything is CSS transitions/animations keyed off data-step; the only script is the
 * ciphertext shimmer on a 48×36 canvas while the photo is sealed.
 */
const TAGS = ['Drop · camera roll', 'Sealing · AES-256-GCM', 'Stored · ciphertext only', 'Relive · decrypted here'];
const HASHES = ['8f3a91c0e2', 'd27be4a1f9', '41c09f7e3b', 'aa90e2d457'];

/** Random-colour bytes painted as pixels, i.e. what ciphertext looks like. */
function paintNoise(c: HTMLCanvasElement) {
  const ctx = c.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(c.width, c.height);
  const bytes = crypto.getRandomValues(new Uint8Array(img.data.length));
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = bytes[i];
    img.data[i + 1] = bytes[i + 1] * 0.6;
    img.data[i + 2] = 120 + (bytes[i + 2] >> 1);
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

export function Journey({ step }: { step: number }) {
  const [images, setImages] = useState<string[]>([]);
  const noise = useRef<HTMLCanvasElement>(null);
  const pixel = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let live = true;
    void loadLensItems().then((list) => {
      if (live) setImages(list.filter((it) => it.type === 'image').map((it) => it.src).slice(0, 8));
    });
    return () => {
      live = false;
    };
  }, []);

  // Chunk texture: one static noise image shared by the four chunks.
  const chunkBg = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 24;
    c.height = 18;
    paintNoise(c);
    return `url(${c.toDataURL()})`;
  }, []);

  // Pixelated copy of the photo: drawn tiny, shown scaled up with hard pixels.
  useEffect(() => {
    const c = pixel.current;
    if (!c || !images[0]) return;
    const img = new Image();
    img.onload = () => c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
    img.src = images[0];
  }, [images]);

  // Ciphertext shimmer while the photo is sealed or stored.
  useEffect(() => {
    const c = noise.current;
    if (!c) return;
    paintNoise(c);
    if (prefersReducedMotion() || (step !== 1 && step !== 2)) return;
    const t = window.setInterval(() => paintNoise(c), 140);
    return () => window.clearInterval(t);
  }, [step]);

  const main = images[0];
  const roll = images.slice(1, 4);
  const album = images.slice(2, 8);

  return (
    <div className="lp-j" data-step={step} aria-hidden>
      <span className="lp-j-tag lp-mono">{TAGS[step]}</span>

      {/* 0 · drop zone, the rest of the camera roll and a cursor */}
      <div className="lp-j-zone" />
      <div className="lp-j-roll">
        {roll.map((src, i) => (
          <img key={src} src={src} alt="" draggable={false} style={{ '--i': i } as CSSProperties} />
        ))}
      </div>
      <MousePointer2 className="lp-j-cursor" size={26} fill="currentColor" />
      <span className="lp-j-chip lp-mono">
        IMG_2041.HEIC · 3.1 MB <b>+247 more</b>
      </span>

      {/* 1 · key rings */}
      <svg className="lp-j-rings" viewBox="0 0 200 200">
        <defs>
          {[90, 76, 62].map((r) => (
            <path key={r} id={`lp-j-ring-${r}`} d={`M 100 ${100 - r} a ${r} ${r} 0 1 1 -0.01 0`} />
          ))}
        </defs>
        {[
          { r: 90, text: 'your password · PBKDF2-SHA256 · 600k rounds · ' },
          { r: 76, text: 'vault key · stays wrapped · ' },
          { r: 62, text: 'item key · one per file · ' },
        ].map(({ r, text }, i) => (
          <g key={r} className="lp-j-ring" style={{ '--i': i } as CSSProperties}>
            <circle cx="100" cy="100" r={r} />
            <text>
              <textPath href={`#lp-j-ring-${r}`}>{text.repeat(r > 80 ? 1 : 2)}</textPath>
            </text>
          </g>
        ))}
      </svg>

      {/* 2 · server rack */}
      <div className="lp-j-rack">
        <span className="lp-j-rack-head lp-mono">Our servers</span>
        {HASHES.map((h, i) => (
          <div key={h} className="lp-j-slot lp-mono" style={{ '--i': i } as CSSProperties}>
            <i />
            <span>{h}…</span>
          </div>
        ))}
      </div>

      {/* the photo itself: clear → pixels → ciphertext (and back) */}
      <div className="lp-j-photo">
        {main ? <img className="lp-j-clear" src={main} alt="" draggable={false} /> : <Scene kind="dusk" seed={3} />}
        <canvas ref={pixel} className="lp-j-pixel" width={24} height={18} />
        <canvas ref={noise} className="lp-j-noise" width={48} height={36} />
        <span className="lp-j-lock">
          <Lock size={16} />
        </span>
      </div>

      {/* 2 · the sealed photo's chunks flying into the rack */}
      <div className="lp-j-chunks">
        {[0, 1, 2, 3].map((i) => (
          <i key={i} style={{ '--i': i, backgroundImage: chunkBg } as CSSProperties} />
        ))}
      </div>

      {/* 3 · the album fanning out */}
      <div className="lp-j-album">
        {album.map((src, i) => (
          <img key={src} src={src} alt="" draggable={false} style={{ '--i': i } as CSSProperties} />
        ))}
      </div>
    </div>
  );
}
