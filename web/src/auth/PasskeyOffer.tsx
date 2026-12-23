import { Check, KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';

export function PasskeyOffer({
  problem,
  busy,
  onAdd,
  onSkip,
}: {
  problem: string;
  busy: boolean;
  onAdd: () => void;
  onSkip: () => void;
}) {
  return (
    <div className="flex w-full flex-col items-center text-center">
      <div className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-xs font-medium text-foreground">
        <Check aria-hidden className="size-3.5 text-emerald-500" strokeWidth={2.25} />
        Account created
      </div>
      <h1 className="mt-4 text-[26px] leading-tight font-semibold tracking-[-0.025em] text-balance">
        Sign in faster next time
      </h1>
      <p className="mt-2 text-base text-muted-foreground text-balance">
        Save a passkey on this device to unlock Botroom with Touch ID, Face ID, or your device PIN.
      </p>
      <div className="mt-6 flex w-full flex-col gap-2.5">
        <Button data-primary-cta="" onClick={onAdd} disabled={busy} size="xl" className="w-full">
          <KeyRound aria-hidden className="size-4" strokeWidth={1.75} />
          {busy ? 'Waiting for device…' : 'Add a passkey'}
        </Button>
        <Button
          onClick={onSkip}
          disabled={busy}
          variant="outline"
          size="xl"
          className="w-full text-muted-foreground"
        >
          Not now
        </Button>
      </div>
      {problem && <FieldError className="mt-3">{problem}</FieldError>}
    </div>
  );
}
