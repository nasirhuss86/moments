import { useEffect, useRef, useState, type ReactNode } from 'react';
import { prefersReducedMotion } from './scroll';

/**
 * Drop-in media slot for the landing page. Put files in /public/landing/ named
 * `<name>.webp|.jpg|.png` (still) and optionally `<name>.mp4` (loop). Whatever
 * exists is used; if nothing does, the fallback (the drawn artwork) stays.
 * See docs/landing-media.md for the slot list and generation prompts.
 */
const IMAGE_EXTS = ['webp', 'jpg', 'png'];

export function Media({ name, className, fallback = null, video = true, alt = '' }: { name: string; className?: string; fallback?: ReactNode; video?: boolean; alt?: string }) {
  const [ext, setExt] = useState(0);
  const [imgOk, setImgOk] = useState(false);
  const [vidOk, setVidOk] = useState(false);
  const [vidFailed, setVidFailed] = useState(!video);
  const box = useRef<HTMLDivElement>(null);
  const vid = useRef<HTMLVideoElement>(null);
  const inView = useRef(false);
  const imgMissing = ext >= IMAGE_EXTS.length;
  const playVideo = video && !vidFailed && !prefersReducedMotion();

  // Only play while on screen; saves battery and bandwidth.
  useEffect(() => {
    const el = box.current;
    const v = vid.current;
    if (!el || !v || !playVideo) return;
    const io = new IntersectionObserver(([e]) => {
      inView.current = e.isIntersecting;
      if (e.isIntersecting) void v.play().catch(() => undefined);
      else v.pause();
    });
    io.observe(el);
    return () => io.disconnect();
  }, [playVideo]);

  if (imgMissing && (vidFailed || !playVideo)) return <>{fallback}</>;
  const ready = imgOk || vidOk;

  return (
    <>
      {!ready && fallback}
      <div ref={box} className={className} data-media-ready={ready || undefined} aria-hidden={alt ? undefined : true} onContextMenu={(e) => e.preventDefault()} onDragStart={(e) => e.preventDefault()}>
        {!imgMissing && (
          <img
            src={`/landing/${name}.${IMAGE_EXTS[ext]}`}
            alt={alt}
            decoding="async"
            loading="lazy"
            draggable={false}
            onContextMenu={(e) => e.preventDefault()}
            onLoad={() => setImgOk(true)}
            onError={() => setExt((n) => n + 1)}
            style={{ opacity: imgOk && !vidOk ? 1 : 0 }}
          />
        )}
        {playVideo && (
          <video
            ref={vid}
            src={`/landing/${name}.mp4`}
            muted
            loop
            playsInline
            preload="metadata"
            draggable={false}
            disablePictureInPicture
            controlsList="nodownload noplaybackrate noremoteplayback"
            onContextMenu={(e) => e.preventDefault()}
            onLoadedData={(e) => {
              setVidOk(true);
              if (inView.current) void e.currentTarget.play().catch(() => undefined);
            }}
            onError={() => setVidFailed(true)}
            style={{ opacity: vidOk ? 1 : 0 }}
          />
        )}
      </div>
    </>
  );
}
