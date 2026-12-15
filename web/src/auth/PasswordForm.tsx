import { useState, type FormEvent } from 'react';
import { Check, Eye, EyeOff, KeyRound, Lock } from 'lucide-react';
import { cn } from '@/lib';
import { accessCopy, type AccessPhase } from './access-flow';
import { AuthField } from './AuthField';

const MIN_PASSWORD_LENGTH = 12;

function PasswordLengthMeter({ length }: { length: number }) {
  const ready = length >= MIN_PASSWORD_LENGTH;
  const widthPct = Math.round(Math.min(1, length / MIN_PASSWORD_LENGTH) * 100);
  return (
    <div className="flex items-center gap-3 px-0.5">
      <div className="h-1 flex-1 overflow-hidden rounded-full bg-secondary">
        <div
          className={cn(
            'h-full rounded-full transition-[width,background-color] duration-[180ms]',
            ready ? 'bg-emerald-500' : 'bg-foreground/45',
          )}
          style={{ width: `${widthPct}%` }}
        />
      </div>
      <span
        className={cn(
          'flex items-center gap-1 text-xs tabular',
          ready ? 'text-foreground' : 'text-muted-foreground',
        )}
      >
        {ready && <Check aria-hidden className="size-3.5 text-emerald-500" strokeWidth={2.25} />}
        {ready ? '12+ characters' : `${length}/${MIN_PASSWORD_LENGTH} characters`}
      </span>
    </div>
  );
}

function PasskeyBanner({ busy, onPasskey }: { busy: boolean; onPasskey: () => void }) {
  return (
    <>
      <button
        type="button"
        data-primary-cta=""
        onClick={onPasskey}
        disabled={busy}
        className="mt-6 flex h-11 items-center justify-center gap-2 rounded-[10px] bg-primary text-base font-medium text-primary-foreground transition-opacity duration-[120ms] hover:opacity-90 disabled:opacity-50"
      >
        <KeyRound aria-hidden className="size-4" strokeWidth={1.75} />
        Sign in with a passkey
      </button>
      <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        or use your password
        <span className="h-px flex-1 bg-border" />
      </div>
    </>
  );
}

function PasswordInput({
  creating,
  password,
  onPassword,
}: {
  creating: boolean;
  password: string;
  onPassword: (password: string) => void;
}) {
  const [showPassword, setShowPassword] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <AuthField
        label="Password"
        type={showPassword ? 'text' : 'password'}
        value={password}
        onChange={onPassword}
        placeholder={creating ? 'At least 12 characters' : 'Enter your password'}
        autoComplete={creating ? 'new-password' : 'current-password'}
        minLength={creating ? MIN_PASSWORD_LENGTH : 1}
        required
        endSlot={
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            className="flex size-10 items-center justify-center rounded-[8px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            {showPassword ? (
              <EyeOff aria-hidden className="size-4" strokeWidth={1.75} />
            ) : (
              <Eye aria-hidden className="size-4" strokeWidth={1.75} />
            )}
          </button>
        }
      />
      {creating && <PasswordLengthMeter length={password.length} />}
    </div>
  );
}

export function PasswordForm({
  phase,
  returnMessage,
  hasPasskeys,
  busy,
  problem,
  name,
  email,
  password,
  onName,
  onEmail,
  onPassword,
  onSubmit,
  onPasskey,
}: {
  phase: Extract<AccessPhase, { kind: 'form' }>;
  returnMessage: string | null;
  hasPasskeys: boolean;
  busy: boolean;
  problem: string;
  name: string;
  email: string;
  password: string;
  onName: (name: string) => void;
  onEmail: (email: string) => void;
  onPassword: (password: string) => void;
  onSubmit: (event: FormEvent) => void;
  onPasskey: () => void;
}) {
  const copy = accessCopy(phase.mode, phase.info);
  const creating = phase.mode !== 'signin';
  const emailLocked =
    phase.mode === 'invite' || (phase.mode === 'setup' && Boolean(phase.info.setupEmail));
  const offerPasskey = !creating && hasPasskeys;
  const subtitle = !creating && returnMessage ? returnMessage : copy.description;

  return (
    <div className="flex flex-col">
      <h1 className="text-center text-[26px] leading-tight font-semibold tracking-[-0.025em] text-balance">
        {copy.heading}
      </h1>
      <p className="mt-2 text-center text-base text-muted-foreground text-balance">{subtitle}</p>
      {offerPasskey && <PasskeyBanner busy={busy} onPasskey={onPasskey} />}
      <form onSubmit={onSubmit} className={cn('flex flex-col gap-4', !offerPasskey && 'mt-6')}>
        {creating && (
          <AuthField
            label="Your name"
            value={name}
            onChange={onName}
            placeholder="What should your bots call you?"
            autoComplete="name"
            required
          />
        )}
        <AuthField
          label="Email"
          type="email"
          value={email}
          onChange={onEmail}
          placeholder="you@example.com"
          autoComplete="username"
          readOnly={emailLocked}
          required
          endSlot={
            emailLocked ? (
              <span className="mr-2 flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-muted-foreground">
                <Lock aria-hidden className="size-3" strokeWidth={2} />
                Verified
              </span>
            ) : undefined
          }
        />
        <PasswordInput creating={creating} password={password} onPassword={onPassword} />
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <button
          type="submit"
          data-primary-cta={!offerPasskey ? '' : undefined}
          disabled={busy}
          className={cn(
            'mt-1 h-11 rounded-[10px] text-base font-medium transition-[opacity,background-color] duration-[120ms] disabled:opacity-50',
            !offerPasskey
              ? 'bg-primary text-primary-foreground hover:opacity-90'
              : 'border border-border bg-secondary/50 text-foreground hover:bg-accent',
          )}
        >
          {busy ? 'One moment…' : copy.submit}
        </button>
      </form>
    </div>
  );
}
