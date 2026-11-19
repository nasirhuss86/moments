import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Droplet, Sparkles } from '../ui/icons';
import { Segmented } from '../ui/Primitives';
import { PRESETS, TINTS, presetOf, type GlassPrefs, type PresetId, type TintId } from '../../utils/glass/prefs';

/**
 * Glass settings, shared by the website (Settings → Glass) and the extension popup: a live preview,
 * style presets, refraction, frost, tint and light effects. Each side styles the cards its own way.
 */
export function GlassControls({
  prefs: p,
  onChange: set,
  bendable,
  cardClass,
  rowClass = '',
  lensClass,
}: {
  prefs: GlassPrefs;
  onChange: (patch: Partial<GlassPrefs>) => void;
  /** False where the browser can't bend the backdrop: refraction and colour fringes do nothing there. */
  bendable: boolean;
  cardClass: string;
  rowClass?: string;
  /** Class that makes the preview lens a glass element on this page. */
  lensClass: string;
}) {
  const preset = presetOf(p);
  return (
    <>
      <Preview lensClass={lensClass} />

      <section className={`${cardClass} flex flex-col gap-4 p-4`}>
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
        <Slider label="Refraction" hint={bendable ? 'How much the edges bend what’s behind' : 'Needs Chrome or Edge on a computer'} value={p.refraction} max={100} disabled={!bendable} onChange={(refraction) => set({ refraction })} format={(v) => `${Math.round(v)}%`} />
        <Slider label="Frost" hint="Blur behind the glass" value={p.frost} max={20} step={0.5} onChange={(frost) => set({ frost })} format={(v) => (v ? `${v}px` : 'Off')} />
      </section>

      <section className={`${cardClass} flex flex-col gap-3.5 p-4`}>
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

      <section className={`${cardClass} flex flex-col p-1.5`}>
        <Effect rowClass={rowClass} icon={<Sparkles size={15} />} title="Rim light" hint="Bright highlight along the edges" checked={p.shine} onChange={() => set({ shine: !p.shine })} />
        <Effect
          rowClass={rowClass}
          icon={<span aria-hidden className="text-[13px] font-black leading-none" style={{ background: 'linear-gradient(90deg,#f43f5e,#22c55e,#3b82f6)', WebkitBackgroundClip: 'text', color: 'transparent' }}>RGB</span>}
          title="Colour fringes"
          hint={bendable ? 'Light splits slightly at the edges, like real glass' : 'Needs Chrome or Edge on a computer'}
          checked={p.dispersion}
          disabled={!bendable}
          onChange={() => set({ dispersion: !p.dispersion })}
        />
        <Effect rowClass={rowClass} icon={<Droplet size={15} />} title="Depth shadow" hint="Glass floats above the background" checked={p.depth} onChange={() => set({ depth: !p.depth })} />
      </section>
    </>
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
        style={{ '--fill': `${(value / max) * 100}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

function Effect({ icon, title, hint, checked, disabled, onChange, rowClass }: { icon: ReactNode; title: string; hint: string; checked: boolean; disabled?: boolean; onChange: () => void; rowClass: string }) {
  return (
    <div className={`${rowClass} flex items-center gap-3 px-2.5 py-2.5 ${disabled ? 'opacity-45' : ''}`}>
      <span className="glass size-8 !shrink-0 !gap-0 text-primary">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-semibold text-fg">{title}</span>
        <span className="block text-[12px] leading-snug text-muted">{hint}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        onClick={onChange}
        className={`relative inline-flex h-[26px] w-[46px] shrink-0 rounded-full p-[3px] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${checked ? 'bg-primary' : 'bg-black/15 dark:bg-white/20'}`}
      >
        <span aria-hidden className={`size-5 rounded-full bg-white shadow-[0_2px_6px_rgb(0_0_0/0.25)] transition-transform duration-200 ${checked ? 'translate-x-5' : 'translate-x-0'}`} />
      </button>
    </div>
  );
}

/**
 * A small scene (a coloured bar and some ciphertext) with a glass lens on top. Drag the lens to see
 * how the current settings bend, blur and tint what's behind it.
 */
function Preview({ lensClass }: { lensClass: string }) {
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
      <p aria-hidden className="absolute inset-x-3 top-3 break-all font-mono text-[12px] font-semibold leading-[17px] tracking-[0.18em] text-fg/45">
        0f3a9c1e77b2d4e05a1f8e3c6b29d07f41ac93e8b5d2706c1fa48e9b3d05c7a2e61f94b8
      </p>
      <div aria-hidden className="absolute inset-x-0 top-[60px] h-[30px] bg-fg/[0.07]" />
      <div aria-hidden className="absolute left-0 right-[36%] top-[60px] h-[30px] rounded-r-full bg-gradient-to-r from-[#0057b8] to-[#0a86d8]" />
      <p aria-hidden className="absolute inset-x-3 bottom-3 font-mono text-[12px] font-semibold tracking-[0.18em] text-fg/45">moments · encrypted</p>
      <div
        aria-hidden
        className={`${lensClass} pointer-events-none absolute top-[27px] h-[96px] w-[150px] !rounded-full`}
        style={{ left: `calc(${x} * (100% - 150px))` }}
      />
    </div>
  );
}
