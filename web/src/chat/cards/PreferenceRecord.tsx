import { SlidersHorizontal } from 'lucide-react';
import { undoPreference, shortTime, type PreferenceAudit } from '@/data';
import { isSuperseded, readable } from '@/transcript';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useWorkspace } from '@/workspace-context';
import { useDecision } from '@/decision-cards';
import { changedBy, renamedWords, settingKey, settingTitle } from './preference-words';
import { Button } from '@/components/ui/button';

function ChangeWords({ row, renamed }: { row: PreferenceAudit; renamed: string | null }) {
  const { state } = useWorkspace();
  if (renamed) return <span className="text-foreground/90">{renamed}</span>;
  return (
    <>
      <span className="text-foreground/90">{settingTitle(settingKey(row))} changed</span>:{' '}
      {readable(row.beforeValue, state.models)} → {readable(row.afterValue, state.models)}
    </>
  );
}

function SupersededUndo() {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-disabled="true"
            variant="ghost"
            size="sm"
            className="-mt-0.5 text-foreground/80 opacity-50"
          >
            Undo
          </Button>
        }
      />
      <TooltipContent>This changed again since, so it can’t be undone here</TooltipContent>
    </Tooltip>
  );
}

export function PreferenceRecord({ row }: { row: PreferenceAudit }) {
  const { state, bot, botId, chatId } = useWorkspace();
  const decision = useDecision(`preference-${row.id}`);
  const renamed = renamedWords(row, state) ?? null;
  const undo = () =>
    void decision.run(() =>
      undoPreference({ botId: botId!, chatId: chatId!, id: row.id, expectedRevision: row.id }),
    );
  return (
    <div id={`preference-${row.id}`} className="mt-3 flex min-h-8 items-start gap-3 text-sm">
      <span className="flex w-5 shrink-0 justify-center pt-0.5">
        <SlidersHorizontal
          aria-hidden
          className="size-3.5 text-muted-foreground"
          strokeWidth={1.75}
        />
      </span>
      <p className="min-w-0 flex-1 text-muted-foreground">
        <ChangeWords row={row} renamed={renamed} />
        {row.created ? (
          <>
            <span className="whitespace-nowrap"> ·</span>{' '}
            <span className="tabular">{shortTime(row.created, state.settings.timezone)}</span>
          </>
        ) : null}
        <span className="whitespace-nowrap text-xs"> ·</span>{' '}
        <span className="text-xs">{changedBy(row, !!renamed, bot?.name)}</span>
        {decision.problem && (
          <span role="alert" className="block text-destructive">
            {decision.problem}
          </span>
        )}
      </p>
      {isSuperseded(row, state.preferenceAudit) ? (
        <SupersededUndo />
      ) : (
        <Button
          disabled={decision.busy || !botId || !chatId}
          onClick={undo}
          variant="ghost"
          size="sm"
          className="-mt-0.5 text-foreground/80"
        >
          Undo
        </Button>
      )}
    </div>
  );
}
