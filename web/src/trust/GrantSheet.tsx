import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn, useOnChange } from '@/lib';
import { PanelSheet } from '@/forms';
import { TRUST_COPY } from './copy';
import type { ExpiryChoice, GrantScope } from './data';

export function GrantSheet({
  open,
  onOpenChange,
  bot,
  crossing,
  to,
  data,
  expiries,
  defaultExpiry,
  preview,
  busy,
  problem,
  onGrant,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bot: ReactNode;
  crossing: ReactNode;
  to: ReactNode;
  data: ReactNode;
  expiries: readonly ExpiryChoice[];
  defaultExpiry: ExpiryChoice | null;
  preview?: ReactNode;
  busy: boolean;
  problem?: string | null;
  onGrant: (expiry: ExpiryChoice, scope: GrantScope) => void;
}) {
  const [picked, setPicked] = useState<ExpiryChoice | null>(null);
  const [scope, setScope] = useState<GrantScope>('bot');
  const [showPreview, setShowPreview] = useState(false);
  useOnChange(open, () => {
    if (!open) return;
    setPicked(null);
    setScope('bot');
    setShowPreview(false);
  });
  const ids = { scope: useId(), expiry: useId() };
  const expiry =
    picked && expiries.includes(picked)
      ? picked
      : defaultExpiry && expiries.includes(defaultExpiry)
        ? defaultExpiry
        : (expiries[0] ?? null);
  const submit = () => {
    if (!busy && expiry) onGrant(expiry, scope);
  };
  const radio = 'size-4 accent-[var(--primary)]';
  const choice = 'flex min-h-9 cursor-pointer items-center gap-2.5 text-sm';
  return (
    <PanelSheet
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
      title={TRUST_COPY.grantTitle}
      onSubmit={submit}
      footer={
        <>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={busy}
            className="h-9 rounded-[10px] border border-input px-4 text-sm font-medium transition-colors duration-[120ms] hover:bg-accent disabled:opacity-50"
          >
            {TRUST_COPY.cancel}
          </button>
          <button
            type="submit"
            disabled={busy || !expiry}
            className="h-9 rounded-[10px] bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors duration-[120ms] hover:bg-primary/90 disabled:opacity-50"
          >
            {busy ? 'Granting…' : TRUST_COPY.grant}
          </button>
        </>
      }
    >
      <div
        data-grant-rows
        className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-baseline gap-x-3 gap-y-3 text-sm"
      >
        <Label>Bot</Label>
        <div data-grant-row="Bot" className="min-w-0 break-words">
          {scope === 'account' ? TRUST_COPY.scopeAccount : bot}
        </div>
        <Label>Crossing</Label>
        <div data-grant-row="Crossing" className="min-w-0 break-words">
          {crossing}
        </div>
        <Label>To</Label>
        <div data-grant-row="To" className="min-w-0 break-words font-mono text-[13px]">
          {to}
        </div>
        <Label>Data</Label>
        <div data-grant-row="Data" className="min-w-0 break-words">
          {data}
        </div>
        <Label id={ids.scope}>Scope</Label>
        <div
          data-grant-row="Scope"
          role="radiogroup"
          aria-labelledby={ids.scope}
          className="flex min-w-0 flex-col"
        >
          {(
            [
              ['bot', TRUST_COPY.scopeThisBot],
              ['account', TRUST_COPY.scopeAccount],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className={choice}>
              <input
                type="radio"
                name={ids.scope}
                value={value}
                checked={scope === value}
                onChange={() => setScope(value)}
                className={radio}
              />
              {label}
            </label>
          ))}
          <p className="text-sm text-muted-foreground">{TRUST_COPY.scopeHelp}</p>
        </div>
        <Label id={ids.expiry}>Expires</Label>
        <div
          data-grant-row="Expires"
          role="radiogroup"
          aria-labelledby={ids.expiry}
          className="flex min-w-0 flex-col"
        >
          {expiries.map((option) => (
            <label key={option} className={choice}>
              <input
                type="radio"
                name={ids.expiry}
                value={option}
                checked={expiry === option}
                onChange={() => setPicked(option)}
                className={radio}
              />
              {TRUST_COPY.expiry[option]}
            </label>
          ))}
        </div>
      </div>
      {preview ? (
        <div className="mt-5">
          <button
            type="button"
            aria-expanded={showPreview}
            onClick={() => setShowPreview(!showPreview)}
            className="flex h-6 items-center gap-1 text-sm text-muted-foreground transition-colors duration-[120ms] hover:text-foreground"
          >
            <ChevronRight
              aria-hidden
              className={cn(
                'size-3.5 transition-transform duration-[120ms]',
                showPreview && 'rotate-90',
              )}
              strokeWidth={1.75}
            />
            Show what would leave
          </button>
          {showPreview && <div className="mt-2 text-sm text-muted-foreground">{preview}</div>}
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {problem}
        </p>
      ) : null}
    </PanelSheet>
  );
}

function Label({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <span id={id} className="text-muted-foreground">
      {children}
    </span>
  );
}
