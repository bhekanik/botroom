import type { Bot, BotComputer } from '@/data';
import { Row } from '@/forms';
import { TextAction } from '../rows';

const STATE: Record<BotComputer['state'], string> = {
  running: 'Running',
  starting: 'Starting',
  stopped: 'Stopped',
  needs_review: 'Needs a look',
  none: 'Not started yet',
};

function placementNote(computer: BotComputer): string | null {
  if (!computer.host || !computer.passedOver.length) return null;
  const names = computer.passedOver.map((host) => host.name).filter(Boolean);
  if (!names.length) return null;
  const list =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  const reason = computer.passedOver.every((host) => host.reason === 'full')
    ? 'full'
    : computer.passedOver.every((host) => host.reason === 'offline')
      ? 'offline'
      : 'offline or full';
  return `On ${computer.host} because ${list} ${names.length === 1 ? 'was' : 'were'} ${reason}. Files it saved on ${list} aren’t here.`;
}

export function ComputerStateRow({
  bot,
  computer,
  onStop,
}: {
  bot: Bot;
  computer: BotComputer;
  onStop: () => void;
}) {
  const live = computer.state === 'running' || computer.state === 'starting';
  const detail = `${STATE[computer.state]}${computer.host && computer.state !== 'none' ? ` on ${computer.host}` : ''}`;
  const note = placementNote(computer);
  return (
    <Row
      label={`${bot.name}’s computer`}
      help={detail}
      below={
        <>
          {note && <p className="pt-1 text-sm text-muted-foreground">{note}</p>}
          {computer.state === 'none' && (
            <p className="pt-1 text-sm text-muted-foreground">
              It starts the first time {bot.name} needs one and keeps its files, browser and tools
              between sessions. Only you can open it.
            </p>
          )}
          {computer.state === 'needs_review' && (
            <p className="pt-1 text-sm text-muted-foreground">
              Its last session didn’t end cleanly. Open the screen to check it.
            </p>
          )}
        </>
      }
    >
      {live ? (
        <TextAction destructive onClick={onStop}>
          Stop
        </TextAction>
      ) : undefined}
    </Row>
  );
}
