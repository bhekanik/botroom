import type { WorkspaceState } from '@/data';
import type { HelperAsked, Row } from '@/transcript';

function startedHelper(output: string): { id: string | null; status: unknown } {
  try {
    const parsed: unknown = JSON.parse(output);
    const result =
      parsed && typeof parsed === 'object'
        ? (parsed as { helperRunId?: unknown; status?: unknown })
        : {};
    return {
      id: typeof result.helperRunId === 'string' ? result.helperRunId : null,
      status: result.status,
    };
  } catch {
    return { id: null, status: null };
  }
}

export function helperAsked(
  row: Extract<Row, { kind: 'steps' }>,
  state: WorkspaceState,
): Extract<Row, { kind: 'helper-asked' }>[] {
  const claimed = new Set<string>();
  return row.steps.flatMap((step) => {
    const { id, status } = startedHelper(step.output);
    const handedOver = status === 'handed_over' && !!id;
    if (step.name !== 'helper_run' && !handedOver) return [];
    const task = (step.args as { task?: unknown } | null)?.task;
    const helper = state.helperRuns.find((run) =>
      id ? run.id === id : !claimed.has(run.id) && run.goal === task,
    );
    if (!helper) return [];
    claimed.add(helper.id);
    return [{ kind: 'helper-asked' as const, key: `helper-${helper.id}`, helper }];
  });
}

const ENDINGS: Record<string, string> = {
  blocked: 'needs you',
  failed: 'could not finish',
  no_report: 'sent no report',
  stopped: 'stopped',
};

export function helperHeading(helper: HelperAsked, now: number) {
  const running = helper.status === 'running';
  const ms = (helper.endedAt ?? now) - helper.startedAt;
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hidden = running ? seconds < 10 : seconds < 1;
  const elapsed = hidden ? null : seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m`;
  const lead = `${running ? 'Asking a helper' : 'Asked a helper'}${helper.model ? ` on ${helper.model}` : ''}`;
  return [lead, elapsed, ENDINGS[helper.status]].filter(Boolean).join(' · ');
}
