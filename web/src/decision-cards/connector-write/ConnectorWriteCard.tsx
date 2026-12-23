import { CardRecord, DecisionCard } from '../DecisionCard';
import { useDecision } from '../decision-state';
import { deadlineWords, shortTime, decideCard, type PolicyCard } from '@/data';
import { keyed } from '@/lib';
import { useWorkspace } from '@/workspace-context';
import { CARD_COPY } from '@/trust';
import { writeRecord, type ConnectorWrite } from './data';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export function ConnectorWriteCard({ card, write }: { card: PolicyCard; write: ConnectorWrite }) {
  const { state, bot } = useWorkspace();
  const decision = useDecision(`policy-${card.id}`, { recoverOnError: true });
  const id = `policy-${card.id}`;
  const zone = state.settings.timezone;
  const pending = card.status === 'pending' && !decision.accepted;
  if (!pending) return <WriteRecord card={card} write={write} accepted={decision.accepted} />;
  const decide = (choice: 'allow' | 'deny') =>
    void decision.run(
      () =>
        decideCard(card.id, {
          fingerprint: card.fingerprint,
          decision: choice,
          remember: false,
          dwellMs: decision.dwell(),
        }),
      choice === 'allow' ? 'You allowed' : 'You denied',
    );
  return (
    <DecisionCard
      id={id}
      botId={bot!.id}
      eyebrow={`${bot!.name} wants to make a sheet`}
      time={shortTime(card.created, zone)}
      title={write.summary}
      problem={decision.problem}
      actions={[
        {
          label: CARD_COPY.deny,
          tone: 'secondary',
          disabled: decision.busy,
          onClick: () => decide('deny'),
        },
        {
          label: CARD_COPY.allow,
          tone: 'primary',
          disabled: decision.busy,
          onClick: () => decide('allow'),
        },
      ]}
    >
      {write.changes.length > 0 && (
        <div className="mt-1 overflow-x-auto rounded-[10px] border border-border">
          <Table data-sheet-changes>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="h-8 px-3 text-xs text-muted-foreground">
                  Cell
                </TableHead>
                <TableHead scope="col" className="h-8 px-3 text-xs text-muted-foreground">
                  New value
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="tabular">
              {keyed(write.changes, (change) => change.cell).map(({ key, item: change }) => (
                <TableRow key={key}>
                  <TableCell className="px-3 py-1.5 text-muted-foreground">{change.cell}</TableCell>
                  <TableCell
                    className="max-w-48 truncate px-3 py-1.5 text-foreground"
                    title={change.after}
                  >
                    {change.after || <span className="italic text-muted-foreground">empty</span>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {write.more > 0 && (
        <p className="text-sm">
          And {write.more} more {write.more === 1 ? 'cell' : 'cells'}.
        </p>
      )}
      <p className="text-sm">{write.route}</p>
      <p className="text-xs">
        Valid until {deadlineWords(card.deadline, zone) ?? 'the task ends'}. Nothing is written
        unless you approve it.
      </p>
    </DecisionCard>
  );
}

function WriteRecord({
  card,
  write,
  accepted,
}: {
  card: PolicyCard;
  write: ConnectorWrite;
  accepted: ReturnType<typeof useDecision>['accepted'];
}) {
  const { state } = useWorkspace();
  const id = `policy-${card.id}`;
  const zone = state.settings.timezone;
  const settled =
    accepted && card.status === 'pending'
      ? { ...card, status: accepted === 'You denied' ? 'denied' : 'approved' }
      : card;
  const record = writeRecord(
    write,
    settled,
    state.jobs.find((job) => job.id === write.jobId),
  );
  const check = record.verb === 'Check the sheet' && write.sheet !== null;
  const after =
    record.next || check ? (
      <>
        {record.next}
        {check && (
          <>
            {record.next ? ' ' : ''}
            <a
              href={`https://docs.google.com/spreadsheets/d/${write.sheet}`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              Open the sheet
            </a>
          </>
        )}
      </>
    ) : undefined;
  return (
    <CardRecord
      id={id}
      verb={record.verb}
      what={record.what}
      detail={record.detail}
      time={shortTime(card.created, zone)}
      tone={record.tone}
      after={after}
    />
  );
}
