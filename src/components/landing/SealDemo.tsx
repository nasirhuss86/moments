import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import { ArrowRight, Check, Copy, Eye, ImagePlus, Lock, ShieldCheck } from 'lucide-react';
import { loadLensItems } from './lensMedia';
import { prefersReducedMotion } from './scroll';
import { PHOTO_EVENT, formatBytes, loadImageData, openImage, openText, paint, sealFileBytes, sealImageData, sealText, toB64, toHex, type SealedImage } from './sealCore';

// Drawn and encrypted at up to 1920×1280 so the photo stays sharp at full width (and on hi-DPI screens).
const MAX_W = 1920;
const MAX_H = 1280;
/** The demo's own photo: a 3840px original (Unsplash, free license), loaded only when the demo is near. */
const DEMO_PHOTO = '/landing/demo-photo.webp';

/** Fallback photo when no media set exists: a dusk scene, drawn so nothing has to be downloaded. */
function drawnDefault(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#1d1450');
  sky.addColorStop(0.55, '#c8507a');
  sky.addColorStop(1, '#ffc38a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#ffe6b8';
  ctx.beginPath();
  ctx.arc(w * 0.62, h * 0.6, h * 0.13, 0, Math.PI * 2);
  ctx.fill();
  const ridge = (pts: number[][], color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (const [x, y] of pts) ctx.lineTo(x * w, y * h);
    ctx.lineTo(w, h);
    ctx.fill();
  };
  ridge([[0, 0.68], [0.18, 0.5], [0.32, 0.63], [0.5, 0.42], [0.68, 0.66], [0.82, 0.52], [1, 0.64]], '#3a2160');
  ridge([[0, 0.82], [0.15, 0.7], [0.34, 0.8], [0.55, 0.62], [0.77, 0.82], [1, 0.72]], '#1b1033');
  return ctx.getImageData(0, 0, w, h);
}

/**
 * "See it encrypt": one photo with a seal line you drag across it. Left of the
 * line is the photo on your device; right of it are the actual AES-256-GCM
 * ciphertext bytes of that photo, painted as pixels — what a server would hold.
 * Underneath: the real IV, size and timing, the caption round trip, and a live
 * strip of the ciphertext bytes. Hold to decrypt runs the real decryption.
 */
/** Copy button whose icon morphs into a check for a moment after copying. */
function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => setDone(false), 1600);
    return () => window.clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      className="lp-copy"
      data-done={done || undefined}
      aria-label={done ? 'Copied' : label}
      title={label}
      disabled={!text}
      onClick={() => void navigator.clipboard?.writeText(text).then(() => setDone(true), () => undefined)}
    >
      <Copy size={16} className="lp-copy-a" aria-hidden />
      <Check size={16} className="lp-copy-b" aria-hidden />
    </button>
  );
}

export function SealDemo() {
  const [sealed, setSealed] = useState<SealedImage | null>(null);
  const [source, setSource] = useState<{ name: string; size: number; stored: number; ms: number } | null>(null);
  const [cut, setCut] = useState(0.5);
  const [holding, setHolding] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [text, setText] = useState('Mum’s 60th. The cake caught fire and nobody minded.');
  const [cipherText, setCipherText] = useState('');
  const [plainShown, setPlainShown] = useState<string | null>(null);
  const textCt = useRef<{ iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const plainCanvas = useRef<HTMLCanvasElement>(null);
  const storedCanvas = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dragging = useRef(false);
  const touched = useRef(false);

  // The picture of the ciphertext comes from sealing the pixels; the size/timing shown
  // come from sealing the file's own bytes, which is what an upload actually stores.
  const userPicked = useRef(false);
  const sealFrom = async (src: Blob | ImageData, meta: { name: string; size: number }, byUser = true) => {
    if (byUser) userPicked.current = true;
    setNote(null);
    try {
      const plain = src instanceof ImageData ? src : await loadImageData(src, MAX_W, MAX_H);
      const image = await sealImageData(plain);
      const file = src instanceof ImageData ? { stored: 12 + image.ct.byteLength, ms: image.ms } : await sealFileBytes(src);
      setSealed(image);
      setSource({ ...meta, ...file });
    } catch {
      setNote('That image format can’t be previewed here. Try a JPG, PNG or WebP.');
    }
  };
  const sealRef = useRef(sealFrom);
  useEffect(() => {
    sealRef.current = sealFrom;
  });

  // Default photo, loaded once the demo is within ~1.5 screens: the 4K demo photo, else the
  // first still from the hero's media set, else the drawn scene. Never replaces a photo the
  // visitor already chose (from here or from the hero).
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    let live = true;
    const loadDefault = async () => {
      const blobOf = async (url: string) => {
        const r = await fetch(url);
        return r.ok ? r.blob() : null;
      };
      let blob = await blobOf(DEMO_PHOTO).catch(() => null);
      if (!blob) {
        const first = (await loadLensItems()).find((it) => it.type === 'image');
        blob = first ? await blobOf(first.src).catch(() => null) : null;
      }
      if (!live || userPicked.current) return;
      if (blob) void sealRef.current(blob, { name: 'IMG_2041.HEIC', size: blob.size }, false);
      else {
        const img = drawnDefault(1440, 960);
        void sealRef.current(img, { name: 'IMG_2041.HEIC', size: img.data.length }, false);
      }
    };
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        void loadDefault();
      },
      { rootMargin: '150% 0px' },
    );
    io.observe(el);
    return () => {
      live = false;
      io.disconnect();
    };
  }, []);

  // A photo dropped on the hero ("See it up close") lands here.
  useEffect(() => {
    const onPhoto = (e: Event) => {
      const file = (e as CustomEvent<File>).detail;
      if (file) void sealRef.current(file, { name: file.name, size: file.size });
    };
    window.addEventListener(PHOTO_EVENT, onPhoto);
    return () => window.removeEventListener(PHOTO_EVENT, onPhoto);
  }, []);

  useEffect(() => {
    paint(plainCanvas.current, sealed?.plain);
    paint(storedCanvas.current, sealed?.noise);
  }, [sealed]);

  // First time the stage scrolls into view, the seal line sweeps across once to show it moves.
  useEffect(() => {
    const el = stage.current;
    if (!el || prefersReducedMotion()) return;
    let raf = 0;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting || touched.current) return;
        io.disconnect();
        const t0 = performance.now();
        const step = (t: number) => {
          if (touched.current) return;
          const k = Math.min(1, (t - t0) / 1800);
          // 0.5 → 0.82 → 0.5, eased
          setCut(0.5 + Math.sin(k * Math.PI) * 0.32 * (1 - k * 0.15));
          if (k < 1) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  // Caption: re-encrypt on every edit (fresh IV each time, like a real save).
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(async () => {
      const s = await sealText(text);
      if (!live) return;
      textCt.current = s;
      const all = new Uint8Array(12 + s.ct.byteLength);
      all.set(s.iv);
      all.set(new Uint8Array(s.ct), 12);
      setCipherText(toB64(all));
    }, 90);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [text]);

  const moveTo = (clientX: number) => {
    const r = stage.current?.getBoundingClientRect();
    if (!r) return;
    touched.current = true;
    setCut(Math.min(1, Math.max(0, (clientX - r.left) / r.width)));
  };
  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    moveTo(e.clientX);
  };
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowLeft' ? -0.05 : e.key === 'ArrowRight' ? 0.05 : e.key === 'Home' ? -1 : e.key === 'End' ? 1 : 0;
    if (!d) return;
    e.preventDefault();
    touched.current = true;
    setCut((c) => Math.min(1, Math.max(0, c + d)));
  };

  const hold = async (on: boolean) => {
    setHolding(on);
    if (!on) {
      setPlainShown(null);
      paint(storedCanvas.current, sealed?.noise);
      return;
    }
    if (textCt.current) setPlainShown(await openText(textCt.current));
    if (sealed) paint(storedCanvas.current, await openImage(sealed));
  };

  const bytes = sealed ? new Uint8Array(sealed.ct) : null;
  const hexStream = bytes ? toHex(bytes.subarray(4096, 4096 + 160)).replace(/(.{2})/g, '$1 ') : '';

  return (
    <div className="lp-lab" data-reveal>
      <div
        ref={stage}
        className="lp-lab-stage"
        data-holding={holding || undefined}
        style={{ '--cut': `${(cut * 100).toFixed(2)}%`, aspectRatio: sealed ? `${sealed.w} / ${sealed.h}` : '3 / 2' } as CSSProperties}
        onPointerDown={onDown}
        onPointerMove={(e) => dragging.current && moveTo(e.clientX)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files[0];
          if (f) void sealFrom(f, { name: f.name, size: f.size });
        }}
      >
        <canvas ref={plainCanvas} className="lp-lab-plain" aria-label="Your photo" />
        <canvas ref={storedCanvas} className="lp-lab-stored" aria-label="The same photo's encrypted bytes, shown as pixels" />
        <span className="lp-lab-tag lp-lab-tag-l">On your device</span>
        <span className="lp-lab-tag lp-lab-tag-r">{holding ? 'Decrypted with your key' : 'What the server stores'}</span>
        <div
          className="lp-lab-line"
          role="slider"
          tabIndex={0}
          aria-label="Seal line: drag to compare the photo with its ciphertext"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(cut * 100)}
          onKeyDown={onKey}
        >
          <span className="lp-lab-handle">
            <Lock size={16} />
          </span>
        </div>
      </div>

      <div className="lp-lab-bar">
        <div className="lp-lab-actions">
          <button type="button" className="lp-chip-btn" onClick={() => fileInput.current?.click()}>
            <ImagePlus size={15} /> Use your own photo
          </button>
          <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && void sealFrom(e.target.files[0], { name: e.target.files[0].name, size: e.target.files[0].size })} />
          <button
            type="button"
            className="lp-chip-btn lp-chip-btn-bright"
            onPointerDown={() => void hold(true)}
            onPointerUp={() => void hold(false)}
            onPointerLeave={() => holding && void hold(false)}
            onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && void hold(true)}
            onKeyUp={(e) => (e.key === ' ' || e.key === 'Enter') && void hold(false)}
          >
            <Eye size={15} /> Hold to decrypt
          </button>
        </div>
        <dl className="lp-lab-stats lp-mono">
          <div>
            <dt>File</dt>
            <dd title={source?.name}>{source ? `${source.name.length > 18 ? source.name.slice(0, 15) + '…' : source.name}` : '…'}</dd>
          </div>
          <div>
            <dt>Key</dt>
            <dd>256-bit · this tab only</dd>
          </div>
          <div>
            <dt>IV</dt>
            <dd>{sealed ? toHex(sealed.iv) : '…'}</dd>
          </div>
          <div>
            <dt>Sealed</dt>
            <dd>{source ? `${formatBytes(source.size)} → ${formatBytes(source.stored)} · ${source.ms < 1 ? '<1' : source.ms.toFixed(1)} ms` : '…'}</dd>
          </div>
        </dl>
      </div>

      <div className="lp-lab-stream lp-mono" aria-hidden>
        <span>{hexStream}</span>
        <span>{hexStream}</span>
      </div>

      <div className="lp-lab-caption">
        <label htmlFor="lp-lab-text">Caption</label>
        <input id="lp-lab-text" value={text} maxLength={140} onChange={(e) => setText(e.target.value)} />
        <ArrowRight size={18} className="lp-lab-arrow" aria-hidden />
        <output className="lp-mono" aria-live="polite" data-plain={plainShown !== null || undefined}>
          {plainShown ?? (cipherText || '…')}
        </output>
        <CopyButton text={cipherText} label="Copy ciphertext" />
      </div>

      {note && <p className="lp-seal-note">{note}</p>}
      <p className="lp-seal-foot">
        <ShieldCheck size={15} /> Real AES-256-GCM, running in this tab. The key was made here, can’t be exported, and nothing is uploaded.
      </p>
    </div>
  );
}
