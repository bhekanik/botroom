import { useId } from 'react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib';
import type { Vault } from './secrets-data';
import { Label } from '@/components/ui/label';
import { FieldLegend, FieldSet } from '@/components/ui/field';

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
    <FieldSet className="gap-1">
      <FieldLegend variant="label" className={cn('mb-1', legendClassName)}>
        {legend}
      </FieldLegend>
      <div className="flex min-h-11 items-center justify-between gap-3 border-b border-border/60 pb-1">
        <div className="flex min-w-0 flex-col">
          <Label htmlFor={`${id}-all`} className="text-base font-normal">
            All your bots
          </Label>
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
          <Label
            htmlFor={`${id}-bot-${bot.id}`}
            className={cn('text-base font-normal', allBots && 'text-muted-foreground')}
          >
            {bot.name}
          </Label>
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
    </FieldSet>
  );
}
