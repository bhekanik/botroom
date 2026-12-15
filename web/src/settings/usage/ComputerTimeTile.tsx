import { formatDuration, type Usage } from '@/data';
import { Delta, Tile } from './UsageTile';
import { computerSeconds } from './usage-glance';

export function ComputerTimeTile({ usage }: { usage: Usage }) {
  const { cloud, local } = computerSeconds(usage);
  return (
    <Tile label="Bot computer time" value={formatDuration(usage.totals.computerSeconds)}>
      <Delta
        current={usage.totals.computerSeconds}
        previous={usage.previous.computerSeconds}
        usage={usage}
      />
      {(cloud > 0 || local > 0) && (
        <ul className="mt-1 flex flex-col gap-0.5">
          {cloud > 0 && (
            <li className="flex justify-between gap-2 text-xs">
              <span className="text-muted-foreground">Cloud</span>
              <span className="tabular shrink-0 whitespace-nowrap text-foreground/85">
                {formatDuration(cloud)}
              </span>
            </li>
          )}
          {local > 0 && (
            <li className="flex justify-between gap-2 text-xs">
              <span className="min-w-0 truncate text-muted-foreground">Your computers</span>
              <span className="shrink-0 whitespace-nowrap">
                <span className="tabular text-foreground/85">{formatDuration(local)}</span>
                <span className="text-muted-foreground"> free</span>
              </span>
            </li>
          )}
        </ul>
      )}
    </Tile>
  );
}
