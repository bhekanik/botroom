import type {
  TrustRead,
  TrustComputers,
} from '../../../contracts/generated/api-types.generated.ts';
import { Group, QuietSelect, Row } from '@/forms';
import { TRUST_COPY, ownComputerLine } from '@/trust';
import { useWorkspace } from '@/workspace-context';

type Status = TrustRead['status'][number];

const day = (value: number) =>
  new Date(value).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const reads = (value: Status['privateData'], what: string) =>
  value.reads === 0
    ? `Has not read ${what}`
    : `Read ${what} in ${value.reads} ${value.reads === 1 ? 'request' : 'requests'}${value.lastAt ? `, last ${day(value.lastAt)}` : ''}`;

export function SafetyBotReach({
  statuses,
  selected,
  onSelect,
  computers,
}: {
  statuses: Status[];
  selected: string | null;
  onSelect: (botId: string) => void;
  computers: TrustComputers | undefined;
}) {
  const { state } = useWorkspace();
  const status = statuses.find((row) => row.botId === selected) ?? statuses[0];
  if (!status) return null;
  const destinations = status.egress
    .map((row) => `${row.sink === 'net.read' ? 'Read from' : 'Send to'} ${row.destination}`)
    .join(' · ');
  return (
    <Group
      title="What this bot can reach"
      action={
        statuses.length > 1 ? (
          <QuietSelect
            label="Bot"
            value={status.botId}
            options={statuses.map((row) => ({ value: row.botId, label: row.botName }))}
            onChange={onSelect}
          />
        ) : (
          <span className="text-sm text-muted-foreground">{status.botName}</span>
        )
      }
    >
      <Row label="Private data" help={reads(status.privateData, 'private data')} />
      <Row label="Outside content" help={reads(status.untrustedContent, 'outside content')} />
      <Row
        label="Where it can send or read"
        help={[destinations || TRUST_COPY.noGrants, ownComputerLine(state, status.botId, computers)]
          .filter(Boolean)
          .join(status.egress.length ? ' · ' : ' ')}
      />
    </Group>
  );
}
