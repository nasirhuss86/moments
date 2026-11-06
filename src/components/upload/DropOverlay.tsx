import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CloudUpload } from 'lucide-react';
import { useUploads } from '../../stores/uploads';
import { useUi } from '../../stores/ui';
import { entriesFromDrop } from '../../utils/pick';

const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');

/** Window-wide drag-and-drop target for uploads on desktop. */
export function DropOverlay() {
  const [active, setActive] = useState(false);
  const depth = useRef(0);
  const enqueue = useUploads((s) => s.enqueue);

  useEffect(() => {
    const enter = (e: DragEvent) => {
      if (!hasFiles(e) || useUi.getState().addSheetOpen) return;
      e.preventDefault();
      depth.current++;
      setActive(true);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setActive(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setActive(false);
      const dt = e.dataTransfer;
      if (!dt) return;
      const files = [...dt.files];
      // Folders need walking; plain files go straight in.
      void entriesFromDrop(dt.items).then(({ entries, hadFolder }) => {
        if (hadFolder) void useUploads.getState().enqueueFolder(entries);
        else if (files.length) enqueue(files);
      });
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [enqueue]);

  if (!active) return null;
  return createPortal(
    <div className="anim-fade-in pointer-events-none fixed inset-0 z-[85] flex items-center justify-center bg-[color-mix(in_srgb,var(--bg)_70%,transparent)] p-6 backdrop-blur-md">
      <div className="absolute inset-4 rounded-[32px] shadow-[inset_0_0_0_2px_var(--primary)]" />
      <div className="anim-pop-in flex flex-col items-center text-center">
        <span className="glass glass-primary size-16">
          <CloudUpload size={28} />
        </span>
        <p className="mt-4 text-[20px] font-bold tracking-[-0.02em] text-fg">Drop files or folders to upload</p>
        <p className="mt-1 text-[14px] text-muted">Files are encrypted on this device first.</p>
      </div>
    </div>,
    document.body,
  );
}
