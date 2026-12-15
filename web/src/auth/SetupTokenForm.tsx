import { useState, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, Terminal } from 'lucide-react';
import { AuthField } from './AuthField';

export function SetupTokenForm({
  setupToken,
  busy,
  problem,
  onChange,
  onSubmit,
}: {
  setupToken: string;
  busy: boolean;
  problem?: string;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="flex flex-col">
      <h1 className="text-center text-[26px] leading-tight font-semibold tracking-[-0.025em] text-balance">
        Unlock your workspace
      </h1>
      <p className="mt-2 text-center text-base text-muted-foreground text-balance">
        Paste the one-time code printed by your server installer to create your owner account.
      </p>
      <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-4">
        <AuthField
          label="Setup token"
          type={visible ? 'text' : 'password'}
          value={setupToken}
          onChange={onChange}
          placeholder="Paste setup code"
          autoComplete="off"
          spellCheck={false}
          mono
          required
          endSlot={
            <button
              type="button"
              onClick={() => setVisible((prev) => !prev)}
              aria-label={visible ? 'Hide setup token' : 'Show setup token'}
              className="flex size-10 items-center justify-center rounded-[8px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              {visible ? (
                <EyeOff aria-hidden className="size-4" strokeWidth={1.75} />
              ) : (
                <Eye aria-hidden className="size-4" strokeWidth={1.75} />
              )}
            </button>
          }
        />
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Terminal aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
          <span>Saved in install-summary.txt on your server.</span>
        </p>
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <button
          type="submit"
          data-primary-cta=""
          disabled={busy || !setupToken.trim()}
          className="mt-1 flex h-11 w-full items-center justify-center gap-2 rounded-[10px] bg-primary text-base font-medium text-primary-foreground transition-opacity duration-[120ms] hover:opacity-90 disabled:opacity-45"
        >
          {busy ? 'Checking…' : 'Continue'}
          {!busy && <ArrowRight aria-hidden className="size-4" strokeWidth={2} />}
        </button>
      </form>
    </div>
  );
}
