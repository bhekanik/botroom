import { useState, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, Terminal } from 'lucide-react';
import { AuthField } from './AuthField';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';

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
            <Button
              onClick={() => setVisible((prev) => !prev)}
              aria-label={visible ? 'Hide setup token' : 'Show setup token'}
              variant="ghost"
              size="icon-lg"
              className="size-10"
            >
              {visible ? (
                <EyeOff aria-hidden className="size-4" strokeWidth={1.75} />
              ) : (
                <Eye aria-hidden className="size-4" strokeWidth={1.75} />
              )}
            </Button>
          }
        />
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Terminal aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
          <span>Saved in install-summary.txt on your server.</span>
        </p>
        {problem && <FieldError>{problem}</FieldError>}
        <Button
          type="submit"
          data-primary-cta=""
          disabled={busy || !setupToken.trim()}
          size="xl"
          className="mt-1 w-full"
        >
          {busy ? 'Checking…' : 'Continue'}
          {!busy && <ArrowRight aria-hidden className="size-4" strokeWidth={2} />}
        </Button>
      </form>
    </div>
  );
}
