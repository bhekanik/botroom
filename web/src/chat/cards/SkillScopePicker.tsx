import { useState } from 'react';
import { onForBot } from '@/data';
import { Face, useWorkspace } from '@/workspace-context';
import { Switch } from '@/components/ui/switch';
import { audienceWords, forEveryBot, type Edit } from './skill-edit';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';

export function SkillScopePicker({
  scope,
  onChange,
}: {
  scope: Edit['scope'];
  onChange: (scope: Edit['scope']) => void;
}) {
  const { state } = useWorkspace();
  const [choosing, setChoosing] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-sm">
        <span className="min-w-0 flex-1">
          <span className="text-muted-foreground">For </span>
          <span className="text-foreground">{audienceWords(scope, state.bots)}</span>
        </span>
        <Button
          aria-expanded={choosing}
          variant="ghost"
          size="sm"
          onClick={() => setChoosing(!choosing)}
        >
          {choosing ? 'Done' : 'Choose bots'}
        </Button>
      </div>
      {choosing && (
        <div className="flex flex-col divide-y divide-border/70 overflow-hidden rounded-[10px] border border-border">
          <Label className="min-h-10 gap-3 px-3 font-normal">
            <span className="flex-1">Every bot</span>
            <Switch
              checked={forEveryBot(scope)}
              onCheckedChange={(all) => onChange({ all, bots: {} })}
              aria-label="Every bot"
            />
          </Label>
          {state.bots.map((b) => (
            <Label key={b.id} className="min-h-10 gap-3 px-3 font-normal">
              <Face botId={b.id} size={20} paused decorative />
              <span className="min-w-0 flex-1 truncate">{b.name}</span>
              <Switch
                checked={onForBot(scope, b.id)}
                aria-label={`Use for ${b.name}`}
                onCheckedChange={(on) =>
                  onChange({ all: scope.all, bots: { ...scope.bots, [b.id]: on } })
                }
              />
            </Label>
          ))}
        </div>
      )}
    </div>
  );
}
