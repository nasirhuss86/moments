import { useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, Droplet, RotateCcw, Sparkles } from '../../../src/components/ui/icons';
import { Segmented } from '../../../src/components/ui/Primitives';
import { DEFAULT_GLASS, PRESETS, TINTS, glassPrefs, onGlassChange, presetOf, setGlassPrefs, type GlassPrefs, type PresetId, type TintId } from '../shared/glassPrefs';
import { IconBtn, Switch } from './rpc';

const useGlass = () => useSyncExternalStore(onGlassChange, glassPrefs);

/** Glass settings: presets, refraction, frost, tint and light effects, with a live preview. */
export function GlassSettings({ onClose }: { onClose: () => void }) {
  const p = useGlass();
  const preset = presetOf(p);
  const set = (patch: Partial<GlassPrefs>) => void setGlassPrefs(patch);

  return (
    <div className="flex flex-col gap-3 anim-glass-in">
      <div className="flex items-center gap-2">
        <IconBtn label="Back" onClick={onClose}><ArrowLeft size={16} /></IconBtn>
        <h2 className="text-[17px] font-bold tracking-[-0.02em] text-fg">Glass</h2>
        <button type="button" onClick={() => set(DEFAULT_GLASS)} className="ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold text-muted hover:text-fg" aria-label="Reset glass to default">
          <RotateCcw size={13} /> Reset
        </button>
      </div>

      <Preview />

      <section className="pane flex flex-col gap-4 p-4">
        <div>
          <p className="mb-2 flex items-baseline justify-between text-[13.5px] font-semibold text-fg">
            Style
            <span className="text-[12px] font-medium text-muted">{preset ? (preset === 'classic' ? 'Default' : '') : 'Custom'}</span>
          </p>
          <Segmented<PresetId | 'custom'>
            label="Glass style"
            value={preset ?? 'custom'}
            onChange={(v) => { if (v !== 'custom') set(PRESETS[v].prefs); }}
            options={(Object.entries(PRESETS) as [PresetId, (typeof PRESETS)[PresetId]][]).map(([value, x]) => ({ value, label: x.label }))}
          />
          {p.classic && <p className="mt-2 text-[12px] leading-snug text-subtle">The original Moments glass. Adjust anything below to make your own.</p>}
        </div>
        <Slider label="Refraction" hint="How much the edges bend what’s behind" value={p.refraction} max={100} onChange={(refraction) => set({ refraction })} format={(v) => `${Math.round(v)}%`} />
        <Slider label="Frost" hint="Blur behind the glass" value={p.frost} max={20} step={0.5} onChange={(frost) => set({ frost })} format={(v) => (v ? `${v}px` : 'Off')} />
      </section>

      <section className="pane flex flex-col gap-3.5 p-4">
        <div>
          <p className="text-[13.5px] font-semibold text-fg">Tint</p>
          <div role="radiogroup" aria-label="Tint" className="mt-2.5 flex flex-wrap gap-[9px]">
            {(Object.entries(TINTS) as [TintId, (typeof TINTS)[TintId]][]).map(([id, t]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={p.tint === id}
                aria-label={t.label}
                title={t.label}
                onClick={() => set({ tint: id, tintStrength: id !== 'none' && p.tintStrength < 8 ? 24 : p.tintStrength })}
                className={`relative size-7 rounded-full transition-transform hover:scale-105 ${p.tint === id ? 'ring-2 ring-primary ring-offset-2 ring-offset-[var(--bg)]' : ''}`}
                style={{ background: id === 'none' ? 'conic-gradient(from 45deg, #fff0, #ffffff80, #fff0, #ffffff80, #fff0)' : t.swatch, boxShadow: 'inset 0 0 0 1px rgb(127 127 127 / 0.35), inset 1px 1px 1px rgb(255 255 255 / 0.6)' }}
              >
                {id === 'none' && <span aria-hidden className="absolute inset-[6px] rounded-full border-[1.5px] border-dashed border-subtle" />}
              </button>
            ))}
          </div>
        </div>
        <Slider label="Tint strength" value={p.tintStrength} max={100} disabled={p.tint === 'none'} onChange={(tintStrength) => set({ tintStrength })} format={(v) => `${Math.round(v)}%`} />
      </section>

      <section className="pane flex flex-col p-1.5">
        <Effect icon={<Sparkles size={15} />} title="Rim light" hint="Bright highlight along the edges" checked={p.shine} onChange={() => set({ shine: !p.shine })} />
        <Effect icon={<span aria-hidden className="text-[13px] font-black leading-none" style={{ background: 'linear-gradient(90deg,#f43f5e,#22c55e,#3b82f6)', WebkitBackgroundClip: 'text', color: 'transparent' }}>RGB</span>} title="Colour fringes" hint="Light splits slightly at the edges, like real glass" checked={p.dispersion} onChange={() => set({ dispersion: !p.dispersion })} />
        <Effect icon={<Droplet size={15} />} title="Depth shadow" hint="Panels float above the background" checked={p.depth} onChange={() => set({ depth: !p.depth })} />
      </section>
    </div>
  );
}

function Slider({ label, hint, value, max, step = 1, disabled, onChange, format }: { label: string; hint?: string; value: number; max: number; step?: number; disabled?: boolean; onChange: (v: number) => void; format: (v: number) => string }) {
  return (
    <label className={`block ${disabled ? 'opacity-45' : ''}`}>
      <span className="flex items-baseline justify-between gap-3">
        <span className="text-[13.5px] font-semibold text-fg">{label}</span>
        <span className="text-[12px] font-semibold tabular-nums text-muted">{format(value)}</span>
      </span>
      {hint && <span className="block text-[12px] text-subtle">{hint}</span>}
      <input
        type="range"
        className="lg-range mt-1.5"
        min={0}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        style={{ '--fill': `${(value / max) * 100}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

function Effect({ icon, title, hint, checked, onChange }: { icon: React.ReactNode; title: string; hint: string; checked: boolean; onChange: () => void }) {
  return (
    <div className="pane-row flex items-center gap-3 px-2.5 py-2.5">
      <span className="glass size-8 !shrink-0 !gap-0 text-primary">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-semibold text-fg">{title}</span>
        <span className="block text-[12px] leading-snug text-muted">{hint}</span>
      </span>
      <Switch checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

/**
 * A small scene (a coloured bar and some ciphertext) with a glass lens on top. Drag the lens to see
 * how the current settings bend, blur and tint what's behind it.
 */
function Preview() {
  const box = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(0.62);
  const drag = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    setX(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
  };
  return (
    <div
      ref={box}
      className="lg-scene relative h-[150px] cursor-grab touch-none select-none overflow-hidden rounded-[22px] active:cursor-grabbing"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag(e); }}
      onPointerMove={(e) => { if (e.buttons) drag(e); }}
      aria-label="Glass preview. Drag to move the lens."
      role="img"
    >
      <p aria-hidden className="absolute inset-x-3 top-3 font-mono text-[12px] font-semibold leading-[17px] tracking-[0.18em] text-fg/45 break-all">
        0f3a9c1e77b2d4e05a1f8e3c6b29d07f41ac93e8b5d2706c1fa48e9b3d05c7a2e61f94b8
      </p>
      <div aria-hidden className="absolute inset-x-0 top-[60px] h-[30px] bg-fg/[0.07]" />
      <div aria-hidden className="absolute left-0 right-[36%] top-[60px] h-[30px] rounded-r-full bg-gradient-to-r from-[#0057b8] to-[#0a86d8]" />
      <p aria-hidden className="absolute inset-x-3 bottom-3 font-mono text-[12px] font-semibold tracking-[0.18em] text-fg/45">moments · encrypted</p>
      <div
        aria-hidden
        className="pane pointer-events-none absolute top-[27px] h-[96px] w-[150px] !rounded-full"
        style={{ left: `calc(${x} * (100% - 150px))` }}
      />
    </div>
  );
}
