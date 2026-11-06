import { useEffect, useState, type ReactNode } from 'react';
import { Button } from './Button';
import { Sheet } from './Sheet';

interface ConfirmProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
}

export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel, danger }: ConfirmProps) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      hideClose
      footer={
        <>
          <Button size="lg" className="w-full sm:h-10 sm:w-auto sm:px-[18px] sm:text-sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="lg"
            variant={danger ? 'danger' : 'primary'}
            className="w-full sm:h-10 sm:w-auto sm:px-[18px] sm:text-sm"
            data-autofocus
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}

interface PromptProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (value: string, secondary: string) => void;
  title: string;
  description?: string;
  label: string;
  initialValue?: string;
  placeholder?: string;
  submitLabel: string;
  /** Optional second field (e.g. album description). */
  secondary?: { label: string; placeholder?: string; initialValue?: string };
  /** Characters to keep selected-out on focus, e.g. a file extension. */
  selectUntil?: (v: string) => number;
}

export function PromptDialog({
  open,
  onClose,
  onSubmit,
  title,
  description,
  label,
  initialValue = '',
  placeholder,
  submitLabel,
  secondary,
  selectUntil,
}: PromptProps) {
  const [value, setValue] = useState(initialValue);
  const [value2, setValue2] = useState(secondary?.initialValue ?? '');

  useEffect(() => {
    if (open) {
      setValue(initialValue);
      setValue2(secondary?.initialValue ?? '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const valid = value.trim().length > 0;
  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!valid) return;
    onSubmit(value.trim(), value2.trim());
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button size="lg" className="w-full sm:h-10 sm:w-auto sm:px-[18px] sm:text-sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="lg"
            variant="primary"
            disabled={!valid}
            className="w-full sm:h-10 sm:w-auto sm:px-[18px] sm:text-sm"
            onClick={() => submit()}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label={label}>
          <input
            data-autofocus
            value={value}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
            onFocus={(e) => {
              if (selectUntil) e.target.setSelectionRange(0, selectUntil(e.target.value));
              else e.target.select();
            }}
            maxLength={120}
            className="input"
          />
        </Field>
        {secondary && (
          <Field label={secondary.label}>
            <textarea
              value={value2}
              placeholder={secondary.placeholder}
              onChange={(e) => setValue2(e.target.value)}
              rows={2}
              maxLength={300}
              className="input resize-none py-3"
            />
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-2">
      <span className="text-[13px] font-semibold text-muted">{label}</span>
      {children}
    </label>
  );
}
