import { useState } from 'react';
import { panelSnapshot, setBotComputerPrivateRange, type Bot, type BotComputer } from '@/data';
import { Group, Row, useBusyAction } from '@/forms';
import { useWorkspace } from '@/workspace-context';
import { PrivateRangeSheet } from './PrivateRangeSheet';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';

function privateRangeLine(range: BotComputer['privateRange']): string {
  if (!range) return 'None open';
  const ends =
    range.expiresAt === null
      ? ''
      : ` until ${new Date(range.expiresAt).toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
  return `${range.cidr}${ends}`;
}

function BotPrivateRangeRow({
  bot,
  range,
  onOpen,
}: {
  bot: Bot;
  range: BotComputer['privateRange'];
  onOpen: () => void;
}) {
  const { refresh } = useWorkspace();
  const closing = useBusyAction();
  return (
    <Row
      label={bot.name}
      help={privateRangeLine(range)}
      below={
        <>
          {range && <p className="pt-1 text-sm text-muted-foreground">{range.reason}</p>}
          {closing.problem && <FieldError className="pt-1">{closing.problem}</FieldError>}
        </>
      }
    >
      {range ? (
        <Button
          variant="outline"
          disabled={closing.busy}
          aria-label={`Close ${range.cidr}`}
          onClick={() => {
            void closing
              .run(() => setBotComputerPrivateRange(bot.id, { remove: true }))
              .finally(() => {
                void refresh();
              });
          }}
        >
          {closing.busy ? 'Closing…' : 'Close'}
        </Button>
      ) : (
        <Button variant="outline" onClick={onOpen}>
          Open one range
        </Button>
      )}
    </Row>
  );
}

export function PrivateNetworkGroup() {
  const { state, refresh } = useWorkspace();
  const [openingFor, setOpeningFor] = useState<Bot | null>(null);
  const botComputers = panelSnapshot(state).botComputers;
  const rows = state.bots
    .map((bot) => ({ bot, computer: botComputers.get(bot.id) }))
    .filter((entry): entry is { bot: Bot; computer: BotComputer } => !!entry.computer);

  if (!rows.length) return null;

  return (
    <>
      <Group title="Private network">
        {rows.map(({ bot, computer }) => (
          <BotPrivateRangeRow
            key={bot.id}
            bot={bot}
            range={computer.privateRange}
            onOpen={() => setOpeningFor(bot)}
          />
        ))}
      </Group>
      {openingFor && (
        <PrivateRangeSheet
          bot={openingFor}
          open={true}
          onOpenChange={(open) => {
            if (!open) setOpeningFor(null);
          }}
          onSaved={() => {
            void refresh();
          }}
        />
      )}
    </>
  );
}
