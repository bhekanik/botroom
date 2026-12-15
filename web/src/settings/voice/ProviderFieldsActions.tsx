import { cn } from '@/lib';
import { primaryButton } from '@/forms';

export function FieldsActions({
  selfHosted,
  busy,
  dirty,
  needsAddress,
}: {
  selfHosted: boolean;
  busy: boolean;
  dirty: boolean;
  needsAddress: boolean;
}) {
  return (
    <>
      <div className="flex gap-2">
        <button
          type="submit"
          className={cn(primaryButton, 'h-9')}
          disabled={busy || !dirty || needsAddress}
        >
          {submitLabel(busy, selfHosted)}
        </button>
        {!busy && (needsAddress || !dirty) && (
          <span className="self-center text-sm text-muted-foreground">
            {needsAddress ? 'Enter the server’s address first.' : 'No changes yet.'}
          </span>
        )}
      </div>
      {selfHosted && (
        <p className="text-sm text-muted-foreground">
          Botroom checks the server answers, then saves the address. Nothing is saved if it can’t
          connect.
        </p>
      )}
    </>
  );
}

function submitLabel(busy: boolean, selfHosted: boolean): string {
  if (selfHosted) return busy ? 'Testing…' : 'Test and save';
  return busy ? 'Saving…' : 'Save settings';
}
