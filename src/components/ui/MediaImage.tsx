import { useState, type CSSProperties } from 'react';
import { CloudCog, FileImage, Film, ImageOff } from 'lucide-react';
import type { Photo } from '../../types';
import { useMediaUrl, type Variant } from '../../services/media';
import { useIsProcessing } from '../../stores/processing';
import { cn } from '../../utils/format';

interface Props {
  photo: Photo;
  variant?: Variant;
  className?: string;
  imgClassName?: string;
  style?: CSSProperties;
  alt?: string;
  /** Show the "Processing" badge while storage is still processing the file. */
  showProcessing?: boolean;
  onLoad?: () => void;
  draggable?: boolean;
}

/** Placeholder art for layout previews when the library is still empty. */
function SampleArt({ hue, className }: { hue: number; className?: string }) {
  return (
    <div
      className={cn('size-full', className)}
      style={{
        background: `linear-gradient(160deg, hsl(${hue} 70% 78%), hsl(${(hue + 40) % 360} 62% 58%) 55%, hsl(${(hue + 80) % 360} 55% 38%))`,
      }}
    />
  );
}

/**
 * Decrypts and shows one variant of an item. Keeps the parent's skeleton until
 * the image is ready, and explains when a file is still processing on storage.
 */
export function MediaImage({ photo, variant = 'thumb', className, imgClassName, style, alt = '', showProcessing, onLoad, draggable = false }: Props) {
  const { url, error } = useMediaUrl(photo.sample === undefined ? photo : null, variant);
  const [loaded, setLoaded] = useState(false);
  const processing = useIsProcessing(photo.id);
  const displayName = photo.fileName || photo.title || 'Media';

  if (photo.sample !== undefined) return <SampleArt hue={photo.sample} className={className} />;

  const noVariant = !photo.parts.thumb && !(variant !== 'thumb' && photo.parts[variant]);
  if (noVariant || error) {
    const Icon = photo.isVideo ? Film : error ? ImageOff : FileImage;
    return (
      <div className={cn('flex size-full flex-col items-center justify-center gap-1.5 bg-surface-2 text-muted', className)} style={style}>
        <Icon size={22} strokeWidth={1.6} aria-hidden />
        {!error && <span className="max-w-[90%] truncate px-2 text-[11px] font-medium">{displayName.split('.').pop()?.toUpperCase()}</span>}
      </div>
    );
  }

  return (
    <div className={cn('relative size-full', className)} style={style}>
      {url && (
        <img
          src={url}
          alt={alt}
          draggable={draggable}
          decoding="async"
          onLoad={() => {
            setLoaded(true);
            onLoad?.();
          }}
          className={cn('img-fade size-full object-cover', loaded && 'is-loaded', imgClassName)}
        />
      )}
      {!url && processing && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-center text-muted">
          <CloudCog size={20} className="animate-pulse" aria-hidden />
          <span className="px-2 text-[11px] font-semibold">Processing…</span>
        </div>
      )}
      {showProcessing && processing && url && <ProcessingBadge />}
    </div>
  );
}

export function ProcessingBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'pointer-events-none absolute bottom-1.5 left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-black/55 px-2 py-0.5 text-[10.5px] font-semibold text-white backdrop-blur-md',
        className,
      )}
      title="Still processing. It’s safe and visible on this device."
    >
      <span className="size-1.5 animate-pulse rounded-full bg-[#f5b83d]" />
      Processing
    </span>
  );
}
