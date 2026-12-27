import { useQuery } from '@tanstack/react-query';
import { Activity } from 'lucide-react';
import { age, dateInfo, listHeartbeatRuns, type Bot, type HeartbeatRunView } from '@/data';
import { Group, Row } from '@/forms';
import { useWorkspace } from '@/workspace-context';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

function badgeLabel(run: HeartbeatRunView): string {
  if (run.status === 'failed' || run.status === 'interrupted') return run.status;
  if (run.verdict) return run.verdict.replace('_', ' ');
  return run.status;
}

export function LogsHeartbeatsSection({
  botId,
  bots,
  showEmpty,
}: {
  botId: string | null;
  bots: readonly Bot[];
  showEmpty: boolean;
}) {
  const { state } = useWorkspace();
  const {
    data: runs,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['heartbeat-runs', botId, state.activityCursor, state.attention?.context],
    queryFn: async () => {
      const result = await listHeartbeatRuns(botId);
      if (!Array.isArray(result?.runs)) throw new Error('Couldn’t load heartbeat checks.');
      return result.runs;
    },
    placeholderData: (previous, query) =>
      query?.queryKey[1] === botId && query.queryKey[3] === state.attention?.context
        ? previous
        : undefined,
    retry: false,
  });

  if (isError) {
    return (
      <Group title="Daily plans" headingLevel="h2">
        <Row label={<span role="alert">Couldn’t load daily plan checks.</span>}>
          <Button variant="outline" onClick={() => void refetch()}>
            Try again
          </Button>
        </Row>
      </Group>
    );
  }

  if (!runs) {
    return showEmpty ? (
      <Group title="Daily plans" headingLevel="h2">
        <Row label={<span role="status">Loading daily plan checks…</span>} />
      </Group>
    ) : null;
  }
  if (!runs.length && !showEmpty) return null;

  const names = new Map(bots.map((b) => [b.id, b.name]));

  return (
    <Group title="Daily plans" headingLevel="h2">
      {runs.length > 0 ? (
        runs.map((run) => {
          const who = run.botName ?? names.get(run.botId) ?? run.botId;
          const stamp = dateInfo(run.created, state.settings.timezone)?.iso;
          const short = age(run.created);
          const rel = short === 'now' ? 'Just now' : `${short} ago`;
          const detail = run.error
            ? `Failed: ${run.error}`
            : run.summary || `Completed (${badgeLabel(run)})`;
          return (
            <Row
              key={run.id}
              label={
                <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <Activity
                    aria-hidden
                    className="size-3.5 text-muted-foreground"
                    strokeWidth={1.75}
                  />
                  <span>{who}</span>
                  <Badge variant="outline" className="text-muted-foreground">
                    {run.trigger} · {badgeLabel(run)}
                  </Badge>
                </span>
              }
              help={detail}
            >
              <span className="shrink-0 text-xs text-muted-foreground" title={stamp}>
                {rel}
              </span>
            </Row>
          );
        })
      ) : (
        <Row
          label="No daily plans yet"
          help="Daily planning checks appear here after they run. Quiet checks and background prep stay out of your chats."
        />
      )}
    </Group>
  );
}
