import { age, panelSnapshot, scheduleTitle, type Bot, type Delivery } from '@/data';
import { providerName } from '@/models';
import { useWorkspace } from '@/workspace-context';
import { Group, ReasonStepNote, Row } from '@/forms';
import { endingSentence, endingStep } from '../../../contracts/display/delivery-ending.ts';

const SOURCE = {
  wake: { word: 'Work check', fallback: 'A work item' },
  schedule: { word: 'Schedule', fallback: 'A scheduled task' },
  helper: { word: 'Helper', fallback: 'A helper’s report' },
  delegate: { word: 'Teammate', fallback: 'A teammate’s task' },
} as const satisfies Record<Delivery['source'], { word: string; fallback: string }>;

function deliveryTitle(line: Delivery): string {
  const { fallback } = SOURCE[line.source];
  if (!line.subject) return fallback;
  return (line.source === 'schedule' ? scheduleTitle(line.subject) : line.subject) || fallback;
}

function deliveryTime(at: number | null): string {
  const short = age(at);
  return short === 'now' ? 'Just now' : `${short} ago`;
}

export function LogsDeliveriesSection({
  botId,
  bots,
  showEmpty,
}: {
  botId: string | null;
  bots: readonly Bot[];
  showEmpty: boolean;
}) {
  const { state } = useWorkspace();
  const all = panelSnapshot(state).deliveries;
  const lines = botId ? all.filter((line) => line.botId === botId) : all;
  const botName = (id: string) => bots.find((bot) => bot.id === id)?.name;

  if (!lines.length && !showEmpty) return null;

  return (
    <Group title="Recent deliveries" headingLevel="h2">
      {lines.length ? (
        lines.map((line) => {
          const step = endingStep(line);
          const failed = line.outcome !== 'accepted';
          const name = !botId ? botName(line.botId) : undefined;
          return (
            <Row
              key={line.id}
              label={<span className="line-clamp-2">{deliveryTitle(line)}</span>}
              help={
                <>
                  {name ? `${name} · ` : ''}
                  {SOURCE[line.source].word} ·{' '}
                  <span
                    className={line.outcome === 'not_accepted' ? 'text-destructive' : undefined}
                  >
                    {endingSentence(line, line.provider ? providerName(line.provider) : undefined)}
                  </span>{' '}
                  · {deliveryTime(line.at)}
                </>
              }
              below={failed && step ? <ReasonStepNote step={step} /> : undefined}
            />
          );
        })
      ) : (
        <Row
          label="No deliveries yet"
          help="Scheduled tasks, work checks, and helper reports appear here after they run."
        />
      )}
    </Group>
  );
}
