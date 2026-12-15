import { describeSchedule, type ScheduleSpecBody } from '@/data';
import { useWorkspace } from '@/workspace-context';
import type { SchedulePreviewState } from './schedule-preview';

function safeZone(zone: string | undefined): string | undefined {
  if (!zone) return undefined;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return zone;
  } catch {
    return undefined;
  }
}

type RunsProps = {
  spec: ScheduleSpecBody | null;
  formProblem: string;
  preview: SchedulePreviewState;
  zone: string | undefined;
};

export function ScheduleNextRuns(props: RunsProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="min-h-16 rounded-[10px] bg-accent/60 px-3 py-2.5 text-sm"
    >
      <Runs {...props} />
    </div>
  );
}

function Runs({ spec, formProblem, preview, zone }: RunsProps) {
  const { state } = useWorkspace();
  if (formProblem) return <span className="text-muted-foreground">{formProblem}</span>;
  if (!preview) return <span className="text-muted-foreground">Working out the next runs…</span>;
  if (preview.problem) return <span className="text-destructive">{preview.problem}</span>;
  if (!preview.occurrences.length) return 'That schedule never runs. Change it.';
  const runLabel = (at: number) =>
    new Date(at).toLocaleString(undefined, {
      timeZone: safeZone(zone),
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  return (
    <>
      <span className="text-muted-foreground">
        {spec ? describeSchedule(spec, state.settings.timezone) : ''} · next runs
      </span>
      <ul className="mt-1 flex flex-col gap-0.5 tabular">
        {preview.occurrences.slice(0, 3).map((at) => (
          <li key={at}>{runLabel(at)}</li>
        ))}
      </ul>
    </>
  );
}
