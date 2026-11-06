import { useUploads } from '../stores/uploads';

export const ACCEPT_MEDIA = 'image/*,video/*';

/** A file plus its path inside an uploaded folder ("Trip/Day 1/IMG_1.jpg"). */
export interface FolderEntry {
  file: File;
  path: string;
}

/** Opens the native file picker and queues the chosen files for encrypted upload. */
export function pickAndUpload(accept = ACCEPT_MEDIA, albumId?: string) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  if (accept) input.accept = accept;
  input.onchange = () => {
    const files = [...(input.files ?? [])];
    if (files.length) useUploads.getState().enqueue(files, albumId);
  };
  input.click();
}

/** Opens the folder picker (all files inside, including subfolders). */
export function pickFolderAndUpload() {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.webkitdirectory = true;
  input.onchange = () => {
    const entries = [...(input.files ?? [])].map((file) => ({ file, path: file.webkitRelativePath || file.name }));
    if (entries.length) void useUploads.getState().enqueueFolder(entries);
  };
  input.click();
}

const SKIP = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|\._.*)$/i;

/** Walks dropped folders (drag & drop) into a flat list of files with their paths. */
export async function entriesFromDrop(items: DataTransferItemList): Promise<{ entries: FolderEntry[]; hadFolder: boolean }> {
  const roots = [...items].map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => Boolean(e));
  const out: FolderEntry[] = [];
  let hadFolder = false;

  const readAll = (reader: FileSystemDirectoryReader) =>
    new Promise<FileSystemEntry[]>((resolve, reject) => {
      const all: FileSystemEntry[] = [];
      // readEntries returns results in batches until it returns an empty list.
      const step = () => reader.readEntries((batch) => (batch.length ? (all.push(...batch), step()) : resolve(all)), reject);
      step();
    });

  const walk = async (entry: FileSystemEntry, prefix: string) => {
    if (entry.isFile) {
      const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
      const path = prefix + file.name;
      if (!SKIP.test(path)) out.push({ file, path });
    } else if (entry.isDirectory) {
      hadFolder = true;
      for (const child of await readAll((entry as FileSystemDirectoryEntry).createReader())) await walk(child, `${prefix}${entry.name}/`);
    }
  };

  for (const r of roots) await walk(r, '');
  return { entries: out, hadFolder };
}
