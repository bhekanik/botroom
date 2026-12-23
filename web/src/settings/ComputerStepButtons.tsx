import { Button } from '@/components/ui/button';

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
        <Button variant="outline" onClick={onBack}>
          Back
        </Button>
      )}
      <Button disabled={disabled} onClick={onNext}>
        {nextLabel}
      </Button>
    </div>
  );
}
