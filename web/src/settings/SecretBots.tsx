import { useId } from 'react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib';
import type { Vault } from './secrets-data';

export function SecretBotsField({
  bots,
  botIds,
  allBots,
  onBotIds,
  onAllBots,
  noBots,
  unscoped,
  legend = 'Bots that can use it',
  legendClassName = 'text-foreground/90',
}: {
  bots: Vault['bots'];
  botIds: string[];
  allBots: boolean;
  onBotIds: (next: (previous: string[]) => string[]) => void;
  onAllBots: (on: boolean) => void;
  noBots: string;
  unscoped?: string;
  legend?: string;
  legendClassName?: string;
}) {
  const id = useId();
  const allowed = new Set(botIds);
  const toggle = (botId: string, on: boolean) =>
    onBotIds((previous) =>
      on ? [...new Set([...previous, botId])] : previous.filter((item) => item !== botId),
    );
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className={cn('mb-1 text-sm', legendClassName)}>{legend}</legend>
      <div className="flex min-h-11 items-center justify-between gap-3 border-b border-border/60 pb-1">
        <div className="flex min-w-0 flex-col">
          <label htmlFor={`${id}-all`} className="text-base">
            All your bots
          </label>
          <span id={`${id}-all-help`} className="text-xs text-muted-foreground">
            Including bots you make later
          </span>
        </div>
        <Switch
          id={`${id}-all`}
          aria-describedby={`${id}-all-help`}
          checked={allBots}
          onCheckedChange={onAllBots}
        />
      </div>
      {bots.length === 0 && <p className="pt-1 text-sm text-muted-foreground">{noBots}</p>}
      {bots.map((bot) => (
        <div key={bot.id} className="flex min-h-9 items-center justify-between gap-3">
          <label
            htmlFor={`${id}-bot-${bot.id}`}
            className={cn('text-base', allBots && 'text-muted-foreground')}
          >
            {bot.name}
          </label>
          <Switch
            id={`${id}-bot-${bot.id}`}
            checked={allBots || allowed.has(bot.id)}
            disabled={allBots}
            onCheckedChange={(on) => toggle(bot.id, on)}
          />
        </div>
      ))}
      {unscoped && bots.length > 0 && !allBots && botIds.length === 0 && (
        <p className="text-xs text-muted-foreground">{unscoped}</p>
      )}
    </fieldset>
  );
}
