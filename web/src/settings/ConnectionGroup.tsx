import { useQuery } from '@tanstack/react-query';
import { ApiError } from '@/data';
import { Group, Row } from '@/forms';
import { ConnectAppleApp } from './ConnectAppleApp';
import { connectionQuery } from './settings-queries';
import { Button } from '@/components/ui/button';

const MODES: Record<string, string> = {
  local: 'Local',
  https: 'HTTPS / reverse proxy',
  tailscale: 'Tailscale',
};
const modeLabel = (mode: string) => MODES[mode] ?? mode;

export function ConnectionGroup() {
  const query = useQuery(connectionQuery);
  if (query.error instanceof ApiError && query.error.status === 404) return null;
  const data = query.data;
  return (
    <Group title="Connection">
      {query.isPending ? (
        <Row label="Mode">
          <span className="text-sm text-muted-foreground">Loading…</span>
        </Row>
      ) : !data ? (
        <Row label="Connection settings" help={query.error ? 'Couldn’t load them.' : undefined}>
          <Button variant="outline" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </Row>
      ) : (
        <>
          <Row label="Mode" help="Set by the host’s own setup.">
            <span className="text-sm text-muted-foreground">{modeLabel(data.effectiveMode)}</span>
          </Row>
          <Row label="Server origin">
            <span
              className="max-w-[260px] truncate font-mono text-xs text-muted-foreground"
              title={data.origin}
            >
              {data.origin}
            </span>
          </Row>
          {data.origins
            .filter((o) => o !== data.origin)
            .map((o) => (
              <Row key={o} label="Also opens at">
                <span
                  className="max-w-[260px] truncate font-mono text-xs text-muted-foreground"
                  title={o}
                >
                  {o}
                </span>
              </Row>
            ))}
          {data.workerOrigin && data.workerOrigin !== data.origin && (
            <Row
              label="Computers connect to"
              help="The address your computers use, which can differ from the one you open in a browser."
            >
              <span
                className="max-w-[260px] truncate font-mono text-xs text-muted-foreground"
                title={data.workerOrigin}
              >
                {data.workerOrigin}
              </span>
            </Row>
          )}
          <ConnectAppleApp origin={data.origin} />
        </>
      )}
    </Group>
  );
}
