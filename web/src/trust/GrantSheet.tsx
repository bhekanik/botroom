import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn, useOnChange } from '@/lib';
import { PanelSheet } from '@/forms';
import { TRUST_COPY } from './copy';
import type { ExpiryChoice, GrantScope } from './data';
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Label } from '@/components/ui/label';
import { FieldError } from '@/components/ui/field';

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
          <Button onClick={() => onOpenChange(false)} disabled={busy} variant="outline" size="lg">
            {TRUST_COPY.cancel}
          </Button>
          <Button type="submit" disabled={busy || !expiry} size="lg">
            {busy ? 'Granting…' : TRUST_COPY.grant}
          </Button>
        </>
      }
    >
      <div
        data-grant-rows
        className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-baseline gap-x-3 gap-y-3 text-sm"
      >
        <RowLabel>Bot</RowLabel>
        <div data-grant-row="Bot" className="min-w-0 break-words">
          {scope === 'account' ? TRUST_COPY.scopeAccount : bot}
        </div>
        <RowLabel>Crossing</RowLabel>
        <div data-grant-row="Crossing" className="min-w-0 break-words">
          {crossing}
        </div>
        <RowLabel>To</RowLabel>
        <div data-grant-row="To" className="min-w-0 break-words font-mono text-[13px]">
          {to}
        </div>
        <RowLabel>Data</RowLabel>
        <div data-grant-row="Data" className="min-w-0 break-words">
          {data}
        </div>
        <RowLabel id={ids.scope}>Scope</RowLabel>
        <RadioGroup
          data-grant-row="Scope"
          aria-labelledby={ids.scope}
          value={scope}
          onValueChange={(next) => {
            if (next === 'bot' || next === 'account') setScope(next);
          }}
          className="min-w-0 gap-0"
        >
          {(
            [
              ['bot', TRUST_COPY.scopeThisBot],
              ['account', TRUST_COPY.scopeAccount],
            ] as const
          ).map(([value, label]) => (
            <Label key={value} className="min-h-9 gap-2.5 font-normal">
              <RadioGroupItem value={value} />
              {label}
            </Label>
          ))}
          <p className="text-sm text-muted-foreground">{TRUST_COPY.scopeHelp}</p>
        </RadioGroup>
        <RowLabel id={ids.expiry}>Expires</RowLabel>
        <RadioGroup
          data-grant-row="Expires"
          aria-labelledby={ids.expiry}
          value={expiry}
          onValueChange={(next) => {
            const picked = expiries.find((option) => option === next);
            if (picked) setPicked(picked);
          }}
          className="min-w-0 gap-0"
        >
          {expiries.map((option) => (
            <Label key={option} className="min-h-9 gap-2.5 font-normal">
              <RadioGroupItem value={option} />
              {TRUST_COPY.expiry[option]}
            </Label>
          ))}
        </RadioGroup>
      </div>
      {preview ? (
        <div className="mt-5">
          <Button
            aria-expanded={showPreview}
            onClick={() => setShowPreview(!showPreview)}
            variant="quiet"
            className="h-6"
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
          </Button>
          {showPreview && <div className="mt-2 text-sm text-muted-foreground">{preview}</div>}
        </div>
      ) : null}
      {problem ? <FieldError className="mt-4">{problem}</FieldError> : null}
    </PanelSheet>
  );
}

function RowLabel({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <span id={id} className="text-muted-foreground">
      {children}
    </span>
  );
}
