import { useQuery } from '@tanstack/react-query';
import { age, readBotComputerActions, type Bot } from '@/data';
import { cn } from '@/lib';
import { stepDetail, stepEnding, stepWords } from '@/trust';
import { Section } from '../rows';

const SHOWN = 6;
const REFRESH_MS = 5000;

const botActionsKey = (botId: string) => ['bot-computer-actions', botId] as const;

export function RecentActions({ bot }: { bot: Bot }) {
  const query = useQuery({
    queryKey: botActionsKey(bot.id),
    queryFn: ({ signal }) => readBotComputerActions(bot.id, SHOWN, signal),
    refetchInterval: () => (document.hidden ? false : REFRESH_MS),
    retry: false,
  });
  const rows = query.data?.actions ?? [];
  if (!rows.length) return null;
  return (
    <Section title="Recent actions">
      <ul
        className="flex flex-col divide-y divide-border/70 overflow-hidden rounded-[14px] bg-muted/55 dark:bg-muted/60"
        aria-label="Recent actions"
      >
        {rows.map((row) => {
          const words = stepWords(row);
          const detail = stepDetail(row);
          const ending = stepEnding(row);
          return (
            <li key={row.id} className="flex min-h-11 items-center gap-2 px-3.5 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium" title={words}>
                  {words}
                </span>
                {detail && (
                  <span className="block truncate text-xs text-muted-foreground">{detail}</span>
                )}
              </span>
              {ending && (
                <span
                  className={cn(
                    'shrink-0 text-xs',
                    row.decision === 'denied' || row.outcome === 'failed'
                      ? 'text-destructive'
                      : 'text-muted-foreground',
                  )}
                >
                  {ending}
                </span>
              )}
              <time
                className="tabular w-8 shrink-0 text-right text-xs text-muted-foreground"
                dateTime={new Date(row.at).toISOString()}
              >
                {age(row.at)}
              </time>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
