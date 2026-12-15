import { cn } from '@/lib';
import { Face } from '@/workspace-context';
import { useWorkspace } from '@/workspace-context';
import type { DreamAllRun } from '@/data';
import { useSettingsNavigation } from '@/routes';
import { outcome, runHeadline } from './dream-all';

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
      <ul
        aria-label="Dream results"
        className="flex flex-col divide-y divide-border/70 overflow-hidden rounded-[14px] bg-card"
      >
        {run.items.map((item) => {
          const bot = state.bots.find((b) => b.id === item.botId);
          const result = outcome(item);
          return (
            <li key={item.botId} className="flex min-h-12 items-center gap-3 px-3.5 py-2">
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
                <button
                  type="button"
                  onClick={() => settings.open('models')}
                  className="h-7 shrink-0 rounded-[6px] px-2 text-sm text-foreground transition-colors duration-[120ms] hover:bg-accent"
                >
                  Open Models
                </button>
              )}
              {bot && item.jobId && (
                <button
                  type="button"
                  onClick={() => onOpenReport(item.botId, item.chatId)}
                  aria-label={`Open ${bot.name}’s report`}
                  className="h-7 shrink-0 rounded-[6px] px-2 text-sm text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground"
                >
                  Report
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
