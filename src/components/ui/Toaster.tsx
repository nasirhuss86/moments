import { createPortal } from 'react-dom';
import { useUi } from '../../stores/ui';

export function Toaster() {
  const toasts = useUi((s) => s.toasts);
  const dismiss = useUi((s) => s.dismissToast);

  return createPortal(
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[calc(96px+env(safe-area-inset-bottom))] z-[95] flex flex-col items-center gap-2 px-4 lg:bottom-8"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="anim-pop-in pointer-events-auto flex min-h-11 max-w-[min(440px,100%)] items-center gap-3 rounded-full bg-[#1c1b29] py-1.5 pl-5 pr-1.5 text-[14px] font-medium text-white shadow-[0_12px_32px_-8px_rgb(0_0_0/0.45)] dark:bg-[#2c2b3a]"
        >
          <span className="py-1.5">{t.message}</span>
          {t.action ? (
            <button
              type="button"
              className="h-8 rounded-full px-3.5 text-[13px] font-semibold text-[#b3aaff] transition-colors hover:bg-white/10"
              onClick={() => {
                t.action!.run();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          ) : (
            <span className="w-3" />
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}
