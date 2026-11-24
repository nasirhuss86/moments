import { useSyncExternalStore } from 'react';
import { ArrowLeft, RotateCcw } from '../../../src/components/ui/icons';
import { GlassControls } from '../../../src/components/glass/GlassControls';
import { DEFAULT_GLASS, glassPrefs, onGlassChange, setGlassPrefs } from '../shared/glassPrefs';
import { IconBtn } from './rpc';

const useGlass = () => useSyncExternalStore(onGlassChange, glassPrefs);

/** Glass settings: presets, refraction, frost, tint and light effects, with a live preview. */
export function GlassSettings({ onClose }: { onClose: () => void }) {
  const p = useGlass();
  return (
    <div className="flex flex-col gap-3 anim-glass-in">
      <div className="flex items-center gap-2">
        <IconBtn label="Back" onClick={onClose}><ArrowLeft size={16} /></IconBtn>
        <h2 className="text-[17px] font-bold tracking-[-0.02em] text-fg">Glass</h2>
        <button type="button" onClick={() => void setGlassPrefs(DEFAULT_GLASS)} className="ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold text-muted hover:text-fg" aria-label="Reset glass to default">
          <RotateCcw size={13} /> Reset
        </button>
      </div>
      <p className="-mt-1 px-1 text-[12px] leading-snug text-muted">Saved to your Moments account when you’re signed in, so the website matches.</p>
      <GlassControls prefs={p} onChange={(patch) => void setGlassPrefs(patch)} bendable cardClass="pane" rowClass="pane-row" lensClass="pane" />
    </div>
  );
}
