import { FileArchive, FileAudio, FileImage, FileText, FileVideo, File as FileIcon, type LucideIcon } from 'lucide-react';
import type { FileKind } from '../../types';
import { cn } from '../../utils/format';

const MAP: Record<FileKind, { icon: LucideIcon; tint: string }> = {
  document: { icon: FileText, tint: 'bg-[#e8f0ff] text-[#3b6fe0] dark:bg-[#3b6fe0]/20 dark:text-[#8db0ff]' },
  video: { icon: FileVideo, tint: 'bg-[#ffe9ef] text-[#e8466b] dark:bg-[#e8466b]/20 dark:text-[#ff8aa5]' },
  image: { icon: FileImage, tint: 'bg-[#ebe8fe] text-[#4938f5] dark:bg-[#8275ff]/20 dark:text-[#b3aaff]' },
  audio: { icon: FileAudio, tint: 'bg-[#fff2df] text-[#d9822b] dark:bg-[#d9822b]/20 dark:text-[#f5b56b]' },
  archive: { icon: FileArchive, tint: 'bg-[#e4f6ee] text-[#16a06b] dark:bg-[#16a06b]/20 dark:text-[#5ad6a2]' },
  other: { icon: FileIcon, tint: 'bg-surface-2 text-muted' },
};

export function FileBadge({ kind, size = 40, className }: { kind: FileKind; size?: number; className?: string }) {
  const { icon: Icon, tint } = MAP[kind];
  return (
    <span
      className={cn('flex shrink-0 items-center justify-center', tint, className)}
      style={{ width: size, height: size, borderRadius: size * 0.3 }}
      aria-hidden
    >
      <Icon size={size * 0.46} strokeWidth={1.9} />
    </span>
  );
}

export function extensionOf(name: string) {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  return m ? m[1].toUpperCase() : '';
}
