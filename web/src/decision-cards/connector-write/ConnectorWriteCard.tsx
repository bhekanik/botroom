import { CardRecord, DecisionCard } from '../DecisionCard';
import { useDecision } from '../decision-state';
import { deadlineWords, shortTime, decideCard, type PolicyCard } from '@/data';
import { keyed } from '@/lib';
import { useWorkspace } from '@/workspace-context';
import { CARD_COPY } from '@/trust';
import { writeRecord, type ConnectorWrite } from './data';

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
          <table data-sheet-changes className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="px-3 py-1.5 font-medium">
                  Cell
                </th>
                <th scope="col" className="px-3 py-1.5 font-medium">
                  New value
                </th>
              </tr>
            </thead>
            <tbody className="tabular">
              {keyed(write.changes, (change) => change.cell).map(({ key, item: change }) => (
                <tr key={key} className="border-b border-border last:border-0">
                  <td className="px-3 py-1.5 whitespace-nowrap text-muted-foreground">
                    {change.cell}
                  </td>
                  <td
                    className="max-w-48 truncate px-3 py-1.5 text-foreground"
                    title={change.after}
                  >
                    {change.after || <span className="italic text-muted-foreground">empty</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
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
