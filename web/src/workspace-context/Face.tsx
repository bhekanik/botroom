import { useLive } from '@/live';
import { BotFace, FaceSchema, seededFace, type ActivityState, type FaceSpec } from '@/faces';
import { useWorkspace } from './workspace-context';

export function Face({
  botId,
  size,
  state,
  paused,
  decorative,
  greet,
  className,
  perform,
}: {
  botId: string;
  size: number;
  state?: ActivityState;
  paused?: boolean;
  decorative?: boolean;
  greet?: boolean;
  className?: string;
  perform?: { seed: string; words: string; active?: boolean };
}) {
  const { state: workspace, faces, activity } = useWorkspace();
  const { status, offline } = useLive();
  const candidate = faces.get(botId);
  const face: FaceSpec =
    candidate && FaceSchema.safeParse(candidate).success ? candidate : seededFace(botId);
  const current = activity(botId);
  const bot = workspace.bots.find((b) => b.id === botId);
  const shown = state ?? current.state;
  const label = decorative
    ? undefined
    : `${bot?.name ?? 'Bot'}, ${current.label || (shown === 'idle' ? 'idle' : shown)}`;
  return (
    <BotFace
      face={face}
      state={shown}
      {...(perform ? { perform } : {})}
      size={size}
      paused={(paused ?? false) || status === 'down' || offline}
      greet={greet ?? false}
      {...(label ? { label } : {})}
      {...(className ? { className } : {})}
    />
  );
}
