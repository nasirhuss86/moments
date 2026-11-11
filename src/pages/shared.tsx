import { CheckCircle2 } from '../components/ui/icons';
import { useUi } from '../stores/ui';
import { Button } from '../components/ui/Button';

/** Enters multi-select mode. Mainly for touch screens, where there is no hover. */
export function SelectButton({ disabled, className }: { disabled?: boolean; className?: string }) {
  const startSelecting = useUi((s) => s.startSelecting);
  return (
    <Button size="sm" icon={CheckCircle2} disabled={disabled} onClick={startSelecting} className={className ?? 'h-9 lg:h-10 lg:px-4'}>
      Select
    </Button>
  );
}
