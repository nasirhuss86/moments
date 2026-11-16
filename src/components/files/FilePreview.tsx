import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, X } from '../ui/icons';
import { useUi } from '../../stores/ui';
import { loadVariant } from '../../services/media';
import { useScrollLock } from '../../hooks/usePresence';
import { saveBlob } from '../../utils/download';
import { reportShareDownload } from '../../services/notifications';
import { formatBytes, formatDate } from '../../utils/format';
import type { LibraryFile } from '../../types';
import { IconButton, Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/Dialogs';
import { FileBadge } from './fileIcons';
import {
  AudioView,
  BinaryView,
  Busy,
  ConvertedImageView,
  CsvView,
  DocxView,
  FontView,
  ImageView,
  JsonView,
  MarkdownView,
  Message,
  PdfView,
  PptxView,
  previewKind,
  SvgView,
  TextView,
  VideoView,
  XlsxView,
  ZipView,
} from './renderers';

const LARGE = 300 * 1024 * 1024;

function Body({ name, mime, blob, onOpenEntry }: { name: string; mime: string; blob: Blob; onOpenEntry: (name: string, data: Blob) => void }) {
  switch (previewKind(name, mime)) {
    case 'image':
      return <ImageView blob={blob} name={name} />;
    case 'convertible-image':
      return <ConvertedImageView blob={blob} name={name} />;
    case 'svg':
      return <SvgView blob={blob} name={name} />;
    case 'pdf':
      return <PdfView blob={blob} />;
    case 'video':
      return <VideoView blob={blob} />;
    case 'audio':
      return <AudioView blob={blob} name={name} />;
    case 'markdown':
      return <MarkdownView blob={blob} />;
    case 'csv':
      return <CsvView blob={blob} name={name} />;
    case 'json':
      return <JsonView blob={blob} />;
    case 'text':
      return <TextView blob={blob} />;
    case 'docx':
      return <DocxView blob={blob} />;
    case 'xlsx':
      return <XlsxView blob={blob} />;
    case 'pptx':
      return <PptxView blob={blob} />;
    case 'zip':
      return <ZipView blob={blob} onOpenEntry={onOpenEntry} />;
    case 'font':
      return <FontView blob={blob} name={name} />;
    default:
      return <BinaryView blob={blob} name={name} />;
  }
}

/** Full-screen preview for any file in the library, decrypted on this device. */
export function FilePreview() {
  const state = useUi((s) => s.filePreview);
  if (!state) return null;
  return createPortal(<Preview files={state.files} start={state.index} />, document.body);
}

function Preview({ files, start }: { files: LibraryFile[]; start: number }) {
  const close = useUi((s) => s.closeFilePreview);
  const [index, setIndex] = useState(start);
  const file = files[index];
  const [blob, setBlob] = useState<Blob | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [downloadConfirm, setDownloadConfirm] = useState(false);
  // Opening a file inside an archive pushes onto this stack.
  const [nested, setNested] = useState<{ name: string; blob: Blob }[]>([]);
  useScrollLock(true);

  useEffect(() => {
    if (file.access?.type !== 'secure') return;
    const onLock = () => close();
    window.addEventListener('secure-vault-lock', onLock);
    return () => window.removeEventListener('secure-vault-lock', onLock);
  }, [file.access, close]);

  const large = file.bytes > LARGE;

  useEffect(() => {
    setBlob(null);
    setError(null);
    setProgress(0);
    setNested([]);
    setConfirmed(false);
  }, [file.id]);

  useEffect(() => {
    if (large && !confirmed) return;
    const ctl = new AbortController();
    void loadVariant({ id: file.id, access: file.access ?? { type: 'own' }, parts: file.parts, mimeType: file.mimeType }, 'orig', setProgress, ctl.signal)
      .then(setBlob)
      .catch((e) => (e as Error).name !== 'AbortError' && setError((e as Error).message));
    return () => ctl.abort();
  }, [file.id, file.parts, file.mimeType, file.access, large, confirmed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'Escape') {
        if (nested.length) setNested((n) => n.slice(0, -1));
        else close();
      } else if (e.key === 'ArrowRight' && !nested.length) setIndex((i) => Math.min(files.length - 1, i + 1));
      else if (e.key === 'ArrowLeft' && !nested.length) setIndex((i) => Math.max(0, i - 1));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, files.length, nested.length]);

  const top = nested[nested.length - 1];
  const name = top?.name ?? file.name;
  const shown = top?.blob ?? blob;
  const canDownload = file.access?.type !== 'share' || file.access.allowDownload;
  const requiresDownloadConfirm = file.access?.type === 'secure' || (file.access?.type === 'share' && file.access.secure);

  return (
    <div role="dialog" aria-modal="true" aria-label={`Preview of ${name}`} className="anim-fade-in fixed inset-0 z-[72] flex flex-col bg-[color-mix(in_srgb,var(--bg)_92%,black)] backdrop-blur-xl">
      <header className="pt-safe flex shrink-0 items-center gap-3 border-b border-line bg-surface/80 px-3 py-2.5 backdrop-blur-xl sm:px-5">
        {nested.length ? (
          <IconButton icon={ChevronLeft} label="Back to archive" size="md" onClick={() => setNested((n) => n.slice(0, -1))} />
        ) : (
          <FileBadge kind={file.kind} size={38} />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14.5px] font-semibold text-fg">{name}</p>
          <p className="truncate text-[12.5px] text-muted">
            {top ? `Inside ${file.name} · ${formatBytes(top.blob.size)}` : `${formatBytes(file.bytes)} · ${file.folder} · ${formatDate(file.updatedAt)}`}
          </p>
        </div>
        {!nested.length && files.length > 1 && (
          <div className="hidden items-center gap-1 sm:flex">
            <IconButton icon={ChevronLeft} label="Previous file" size="md" disabled={index === 0} onClick={() => setIndex((i) => i - 1)} />
            <span className="w-14 text-center text-[12.5px] tabular-nums text-muted">
              {index + 1}/{files.length}
            </span>
            <IconButton icon={ChevronRight} label="Next file" size="md" disabled={index === files.length - 1} onClick={() => setIndex((i) => i + 1)} />
          </div>
        )}
        {canDownload && <IconButton icon={Download} label="Download" size="md" disabled={!shown} onClick={() => {
          if (!shown) return;
          if (requiresDownloadConfirm) setDownloadConfirm(true);
          else { saveBlob(shown, name); reportShareDownload([file]); }
        }} />}
        <IconButton icon={X} label="Close preview" size="md" onClick={close} />
      </header>

      <div className="relative flex min-h-0 flex-1 items-center justify-center p-3 sm:p-6">
        {error ? (
          <Message title="Couldn’t open this file" body={error} />
        ) : large && !confirmed ? (
          <div className="flex flex-col items-center text-center">
            <FileBadge kind={file.kind} size={64} />
            <p className="mt-4 text-[16px] font-semibold text-fg">{formatBytes(file.bytes)} file</p>
            <p className="mt-1 max-w-sm text-[14px] text-muted">Previewing decrypts the whole file in this tab, which takes a while and uses a lot of memory.</p>
            <Button variant="primary" className="mt-5" onClick={() => setConfirmed(true)}>
              Preview anyway
            </Button>
          </div>
        ) : !shown ? (
          <div className="w-full max-w-xs">
            <Busy text={progress ? `Decrypting… ${Math.round(progress * 100)}%` : 'Decrypting…'} />
            {progress > 0 && (
              <div className="mx-auto mt-3 h-1 w-48 overflow-hidden rounded-full bg-primary-soft">
                <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${progress * 100}%` }} />
              </div>
            )}
          </div>
        ) : (
          <div className="flex size-full max-w-6xl items-center justify-center">
            <Body key={`${file.id}:${nested.length}`} name={name} mime={top ? '' : file.mimeType} blob={shown} onOpenEntry={(n, d) => setNested((s) => [...s, { name: n, blob: d }])} />
          </div>
        )}
      </div>
      <ConfirmDialog
        open={downloadConfirm}
        onClose={() => setDownloadConfirm(false)}
        onConfirm={() => { if (shown) { saveBlob(shown, name); reportShareDownload([file]); } }}
        title="Download decrypted document?"
        description="This saves a readable copy to this device. Make sure it is stored somewhere private."
        confirmLabel="Download"
      />
    </div>
  );
}
