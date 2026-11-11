import { useEffect, useRef, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowRight, Eye, ImageUp, Lock, X } from 'lucide-react';
import { PHOTO_EVENT, PICK_EVENT, formatBytes, loadImageData, openImage, paint, sealFileBytes, sealImageData, toHex, type SealedImage } from './sealCore';

type Result = { file: File; sealed: SealedImage; stored: number; ms: number };

/**
 * Drop a photo anywhere on the hero (or pick one from the search field) and it's
 * encrypted right there: the original next to the bytes a server would hold,
 * with a real "hold to decrypt". Nothing is uploaded.
 */
export function HeroDrop({ target }: { target: RefObject<HTMLElement | null> }) {
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [holding, setHolding] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const plainCanvas = useRef<HTMLCanvasElement>(null);
  const storedCanvas = useRef<HTMLCanvasElement>(null);

  const handle = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setNote('Videos and documents are sealed the same way. For this demo, drop a photo.');
      return;
    }
    setNote(null);
    setBusy(true);
    try {
      const plain = await loadImageData(file, 720, 540);
      const [sealed, bytes] = await Promise.all([sealImageData(plain), sealFileBytes(file)]);
      setResult({ file, sealed, ...bytes });
    } catch {
      setNote('That format can’t be previewed in the browser. Try a JPG, PNG or WebP.');
    } finally {
      setBusy(false);
    }
  };
  const handleRef = useRef(handle);
  useEffect(() => {
    handleRef.current = handle;
  });

  // Drag & drop over the whole hero, plus "open the picker" from the search field.
  useEffect(() => {
    const el = target.current;
    if (!el) return;
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      void handleRef.current(e.dataTransfer!.files[0]);
    };
    const pick = () => input.current?.click();
    el.addEventListener('dragenter', enter);
    el.addEventListener('dragover', over);
    el.addEventListener('dragleave', leave);
    el.addEventListener('drop', drop);
    window.addEventListener(PICK_EVENT, pick);
    return () => {
      el.removeEventListener('dragenter', enter);
      el.removeEventListener('dragover', over);
      el.removeEventListener('dragleave', leave);
      el.removeEventListener('drop', drop);
      window.removeEventListener(PICK_EVENT, pick);
    };
  }, [target]);

  useEffect(() => {
    paint(plainCanvas.current, result?.sealed.plain);
    paint(storedCanvas.current, result?.sealed.noise);
  }, [result]);

  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(null), 5000);
    return () => window.clearTimeout(t);
  }, [note]);

  const hold = async (on: boolean) => {
    setHolding(on);
    if (!result) return;
    paint(storedCanvas.current, on ? await openImage(result.sealed) : result.sealed.noise);
  };

  const close = () => {
    setResult(null);
    setHolding(false);
  };

  const openInDemo = () => {
    if (!result) return;
    window.dispatchEvent(new CustomEvent(PHOTO_EVENT, { detail: result.file }));
    document.querySelector('.lp-lab')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    close();
  };

  return (
    <>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => void handle(e.target.files?.[0]).finally(() => (e.target.value = ''))} />

      <div className="lp-drop-veil" data-on={dragging || busy || undefined} aria-hidden={!dragging && !busy}>
        <div className="lp-drop-ring">
          <ImageUp size={28} />
          <strong>{busy ? 'Encrypting…' : 'Drop it to encrypt it, right here'}</strong>
          <span>It stays in this tab. Nothing is uploaded.</span>
        </div>
      </div>

      {note && (
        <p className="lp-drop-note" role="status">
          {note}
        </p>
      )}

      {result && (
        <div className="lp-drop-card" role="dialog" aria-label="Your photo, encrypted in this tab">
          <header>
            <span className="lp-drop-title">
              <Lock size={15} /> Encrypted in this tab
            </span>
            <button type="button" className="lp-drop-x" onClick={close} aria-label="Close">
              <X size={18} />
            </button>
          </header>
          <div className="lp-drop-pair">
            <figure>
              <canvas ref={plainCanvas} aria-label="Your photo" />
              <figcaption>
                <span>On your device</span>
                <span className="lp-mono">{formatBytes(result.file.size)}</span>
              </figcaption>
            </figure>
            <figure data-holding={holding || undefined}>
              <canvas ref={storedCanvas} aria-label="Encrypted bytes shown as pixels" />
              <figcaption>
                <span>{holding ? 'Decrypted with your key' : 'What a server would store'}</span>
                <span className="lp-mono">{formatBytes(result.stored)}</span>
              </figcaption>
            </figure>
          </div>
          <p className="lp-drop-meta lp-mono">
            AES-256-GCM · IV {toHex(result.sealed.iv, 6)}… · sealed in {result.ms < 1 ? '<1' : result.ms.toFixed(1)} ms · ciphertext drawn as pixels
          </p>
          <div className="lp-drop-actions">
            <button
              type="button"
              className="lp-chip-btn"
              onPointerDown={() => void hold(true)}
              onPointerUp={() => void hold(false)}
              onPointerLeave={() => holding && void hold(false)}
              onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && void hold(true)}
              onKeyUp={(e) => (e.key === ' ' || e.key === 'Enter') && void hold(false)}
            >
              <Eye size={15} /> Hold to decrypt
            </button>
            <button type="button" className="lp-chip-btn" onClick={openInDemo}>
              See it up close <ArrowDown size={15} />
            </button>
            <Link to="/signup" className="lp-chip-btn lp-chip-btn-bright">
              Keep it safe <ArrowRight size={15} />
            </Link>
          </div>
        </div>
      )}
    </>
  );
}
