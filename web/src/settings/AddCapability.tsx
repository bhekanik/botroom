import { useId, useState } from 'react';
import { useOnChange } from '@/lib';
import { errorMessage, grantCapability } from '@/data';
import { GrantSheet, TRUST_COPY, addExpiries, type ExpiryChoice, type GrantScope } from '@/trust';
import { fieldClass } from '@/forms';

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
  const ids = { crossing: useId(), data: useId() };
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
  const choice = 'flex min-h-9 cursor-pointer items-center gap-2.5 text-sm font-sans';
  const radio = 'size-4 accent-[var(--primary)]';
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
        <select
          aria-label="Bot"
          value={activeBotId}
          onChange={(event) => setBotId(event.target.value)}
          className={fieldClass}
        >
          {bots.map((bot) => (
            <option key={bot.id} value={bot.id}>
              {bot.name}
            </option>
          ))}
        </select>
      }
      crossing={
        <div role="radiogroup" aria-label="Crossing" className="flex flex-col">
          {(['net.read', 'net.send'] as const).map((option) => (
            <label key={option} className={choice}>
              <input
                type="radio"
                name={ids.crossing}
                checked={crossing === option}
                onChange={() => setCrossing(option)}
                className={radio}
              />
              {option === 'net.read'
                ? 'Read from a host (GET/HEAD)'
                : 'Send to a recipient or host'}
            </label>
          ))}
        </div>
      }
      to={
        <input
          aria-label="To"
          value={destination}
          onChange={(event) => setDestination(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder={crossing === 'net.read' ? 'api.github.com' : 'sam@example.com'}
          className={fieldClass}
        />
      }
      data={
        crossing === 'net.read' ? (
          <div role="radiogroup" aria-label="Data" className="flex flex-col">
            {(['private', 'public'] as const).map((option) => (
              <label key={option} className={choice}>
                <input
                  type="radio"
                  name={ids.data}
                  checked={readClass === option}
                  onChange={() => setReadClass(option)}
                  className={radio}
                />
                {TRUST_COPY.dataClass(option)}
              </label>
            ))}
          </div>
        ) : (
          TRUST_COPY.dataClass('private')
        )
      }
    />
  );
}
