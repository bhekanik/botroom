import { Check, KeyRound } from 'lucide-react';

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
        <button
          type="button"
          data-primary-cta=""
          onClick={onAdd}
          disabled={busy}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-[10px] bg-primary text-base font-medium text-primary-foreground transition-opacity duration-[120ms] hover:opacity-90 disabled:opacity-50"
        >
          <KeyRound aria-hidden className="size-4" strokeWidth={1.75} />
          {busy ? 'Waiting for device…' : 'Add a passkey'}
        </button>
        <button
          type="button"
          onClick={onSkip}
          disabled={busy}
          className="h-11 w-full rounded-[10px] border border-border bg-transparent text-base font-medium text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          Not now
        </button>
      </div>
      {problem && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}
