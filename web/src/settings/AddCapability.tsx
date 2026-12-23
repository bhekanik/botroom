import { useState } from 'react';
import { useOnChange } from '@/lib';
import { errorMessage, grantCapability } from '@/data';
import { GrantSheet, TRUST_COPY, addExpiries, type ExpiryChoice, type GrantScope } from '@/trust';
import { SelectField } from '@/forms';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';

const DAY = 24 * 60 * 60 * 1000;
const HOST =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AddCapability({
  open,
  onOpenChange,
  bots,
  onRefresh,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bots: { id: string; name: string }[];
  onRefresh: () => void;
}) {
  const [botId, setBotId] = useState(bots[0]?.id ?? '');
  const activeBotId = bots.some((bot) => bot.id === botId) ? botId : (bots[0]?.id ?? '');
  const [crossing, setCrossing] = useState<'net.read' | 'net.send'>('net.read');
  const [readClass, setReadClass] = useState<'private' | 'public'>('private');
  const [destination, setDestination] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useOnChange(open, () => {
    if (!open) return;
    setProblem(null);
    setDestination('');
  });
  const dataClass = crossing === 'net.read' ? readClass : 'private';
  const { expiry: defaultExpiry, expiries } = addExpiries(crossing, dataClass);
  const value = destination.trim().toLowerCase();
  const valid = crossing === 'net.read' ? HOST.test(value) : EMAIL.test(value) || HOST.test(value);
  const submit = (expiry: ExpiryChoice, scope: GrantScope) => {
    if (busy) return;
    if (!valid || (scope === 'bot' && !activeBotId)) {
      setProblem(
        scope === 'bot' && !activeBotId
          ? 'Create a bot first, or grant access to all your bots.'
          : crossing === 'net.read'
            ? 'Enter one exact host name, like api.github.com.'
            : 'Enter one email address or one exact host name.',
      );
      return;
    }
    setBusy(true);
    setProblem(null);
    const expiresAt = expiry === 'none' ? null : Date.now() + (expiry === '30d' ? 30 : 90) * DAY;
    const target = scope === 'account' ? '*' : activeBotId;
    const body =
      crossing === 'net.read'
        ? {
            botId: target,
            sink: crossing,
            scope: { hosts: [value], methods: ['GET', 'HEAD'] as ['GET', 'HEAD'] },
            dataClass,
            expiresAt,
          }
        : {
            botId: target,
            sink: crossing,
            scope: EMAIL.test(value)
              ? { recipients: [value] }
              : { hosts: [value], methods: ['POST' as const] },
            dataClass,
            expiresAt,
          };
    void grantCapability(body)
      .then(() => {
        setDestination('');
        onOpenChange(false);
        onRefresh();
      })
      .catch((reason) => {
        setProblem(errorMessage(reason));
        onRefresh();
      })
      .finally(() => setBusy(false));
  };
  return (
    <GrantSheet
      open={open}
      onOpenChange={onOpenChange}
      busy={busy}
      problem={problem}
      onGrant={submit}
      expiries={expiries}
      defaultExpiry={defaultExpiry}
      bot={
        <SelectField
          label="Bot"
          value={activeBotId}
          onChange={setBotId}
          options={bots.map((bot) => ({ value: bot.id, label: bot.name }))}
        />
      }
      crossing={
        <RadioGroup
          aria-label="Crossing"
          value={crossing}
          onValueChange={(next) => {
            if (next === 'net.read' || next === 'net.send') setCrossing(next);
          }}
          className="gap-0"
        >
          {(['net.read', 'net.send'] as const).map((option) => (
            <Label key={option} className="min-h-9 gap-2.5 font-normal">
              <RadioGroupItem value={option} />
              {option === 'net.read'
                ? 'Read from a host (GET/HEAD)'
                : 'Send to a recipient or host'}
            </Label>
          ))}
        </RadioGroup>
      }
      to={
        <Input
          aria-label="To"
          value={destination}
          onChange={(event) => setDestination(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder={crossing === 'net.read' ? 'api.github.com' : 'sam@example.com'}
        />
      }
      data={
        crossing === 'net.read' ? (
          <RadioGroup
            aria-label="Data"
            value={readClass}
            onValueChange={(next) => {
              if (next === 'private' || next === 'public') setReadClass(next);
            }}
            className="gap-0"
          >
            {(['private', 'public'] as const).map((option) => (
              <Label key={option} className="min-h-9 gap-2.5 font-normal">
                <RadioGroupItem value={option} />
                {TRUST_COPY.dataClass(option)}
              </Label>
            ))}
          </RadioGroup>
        ) : (
          TRUST_COPY.dataClass('private')
        )
      }
    />
  );
}
