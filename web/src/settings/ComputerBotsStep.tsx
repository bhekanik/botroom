import { Check } from 'lucide-react';
import { cn } from '@/lib';
import { Face, useWorkspace } from '@/workspace-context';
import { Switch } from '@/components/ui/switch';
import { Group, Row } from '@/forms';
import { StepButtons } from './ComputerStepButtons';

export function BotsStep({
  allBots,
  chosen,
  canContinue,
  onAllBots,
  onChosen,
  onBack,
  onNext,
}: {
  allBots: boolean;
  chosen: string[];
  canContinue: boolean;
  onAllBots: (on: boolean) => void;
  onChosen: (next: string[]) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const { bots } = useWorkspace().state;
  const picked = new Set(chosen);
  return (
    <div className="flex flex-col gap-6">
      <Group title="Which bots can use it">
        <Row label="All bots" labelFor="add-all-bots" help="Including bots you make later">
          <Switch id="add-all-bots" checked={allBots} onCheckedChange={onAllBots} />
        </Row>
      </Group>
      {!allBots && (
        <div
          role="group"
          aria-label="Choose bots"
          className="grid grid-cols-2 gap-2 sm:grid-cols-3"
        >
          {bots.map((bot) => {
            const on = picked.has(bot.id);
            return (
              <button
                key={bot.id}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  onChosen(on ? chosen.filter((id) => id !== bot.id) : [...chosen, bot.id])
                }
                className={cn(
                  'flex h-12 items-center gap-2.5 rounded-[10px] px-3 text-left text-base ring-1 transition-colors duration-[120ms]',
                  on ? 'bg-accent ring-ring/60' : 'ring-input hover:bg-accent/60',
                )}
              >
                <Face botId={bot.id} size={28} decorative paused />
                <span className="min-w-0 flex-1 truncate">{bot.name}</span>
                {on && <Check aria-hidden className="size-4 text-foreground" strokeWidth={2} />}
              </button>
            );
          })}
        </div>
      )}
      <StepButtons
        onBack={onBack}
        onNext={onNext}
        disabled={!canContinue}
        nextLabel="Get the command"
        hint={!canContinue ? 'Choose at least one bot.' : undefined}
      />
    </div>
  );
}
