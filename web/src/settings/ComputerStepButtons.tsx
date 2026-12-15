import { primaryButton, quietButton } from '@/forms';

export function StepButtons({
  onBack,
  onNext,
  disabled,
  nextLabel = 'Continue',
  hint,
}: {
  onBack?: () => void;
  onNext: () => void;
  disabled?: boolean;
  nextLabel?: string;
  hint?: string | undefined;
}) {
  return (
    <div className="flex items-center justify-end gap-2">
      {hint && <span className="mr-auto text-sm text-muted-foreground">{hint}</span>}
      {onBack && (
        <button type="button" className={quietButton} onClick={onBack}>
          Back
        </button>
      )}
      <button type="button" className={primaryButton} disabled={disabled} onClick={onNext}>
        {nextLabel}
      </button>
    </div>
  );
}
