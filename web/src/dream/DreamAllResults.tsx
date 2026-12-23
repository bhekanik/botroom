import { cn } from '@/lib';
import { Face } from '@/workspace-context';
import { useWorkspace } from '@/workspace-context';
import type { DreamAllRun } from '@/data';
import { useSettingsNavigation } from '@/routes';
import { outcome, runHeadline } from './dream-all';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Item } from '@/components/ui/item';

export function DreamAllResults({
  run,
  onOpenReport,
  headline = true,
}: {
  run: DreamAllRun;
  onOpenReport: (botId: string, chatId: string | null) => void;
  headline?: boolean;
}) {
  const { state } = useWorkspace();
  const settings = useSettingsNavigation();
  return (
    <div className="flex flex-col gap-2">
      {headline && (
        <p className="px-1 text-sm text-muted-foreground" aria-live="polite">
          {runHeadline(run)}
        </p>
      )}
      <Card variant="plain" size="list" render={<ul />} aria-label="Dream results">
        {run.items.map((item) => {
          const bot = state.bots.find((b) => b.id === item.botId);
          const result = outcome(item);
          return (
            <Item render={<li />} key={item.botId} className="min-h-12 py-2">
              {bot ? (
                <Face botId={bot.id} size={28} decorative className="shrink-0" />
              ) : (
                <span aria-hidden className="size-7 shrink-0 rounded-full bg-muted" />
              )}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-base">{bot?.name ?? 'Removed bot'}</span>
                <span
                  className={cn(
                    'text-sm',
                    result.tone === 'bad'
                      ? 'text-destructive'
                      : result.tone === 'normal'
                        ? 'text-foreground/80'
                        : 'text-muted-foreground',
                  )}
                >
                  {result.label}
                  {result.detail ? ` · ${result.detail}` : ''}
                </span>
              </span>
              {result.models && (
                <Button
                  onClick={() => settings.open('models')}
                  variant="ghost"
                  size="sm"
                  className="text-foreground"
                >
                  Open Models
                </Button>
              )}
              {bot && item.jobId && (
                <Button
                  onClick={() => onOpenReport(item.botId, item.chatId)}
                  aria-label={`Open ${bot.name}’s report`}
                  variant="ghost"
                  size="sm"
                >
                  Report
                </Button>
              )}
            </Item>
          );
        })}
      </Card>
    </div>
  );
}
