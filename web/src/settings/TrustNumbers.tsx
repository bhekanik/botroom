import { Group, Row } from '@/forms';
import {
  EMPTY,
  approvalWords,
  cardsWords,
  decidedCards,
  dwellWords,
  falsePositiveWords,
  repeatWords,
  type FatigueMetrics,
} from './trust-number-words';

export type { FatigueMetrics } from './trust-number-words';

export function TrustNumbers({ metrics }: { metrics: FatigueMetrics }) {
  const empty =
    !metrics.cardsPerMarkedReply.markedReplies &&
    !decidedCards(metrics.approval) &&
    !metrics.repeatAsks.shown;
  return (
    <Group
      title="Approval numbers"
      action={
        <span className="text-sm text-muted-foreground">Last {metrics.window.days} days</span>
      }
    >
      {empty ? <Row label={EMPTY} /> : <NumberRows metrics={metrics} />}
    </Group>
  );
}

function NumberRows({ metrics }: { metrics: FatigueMetrics }) {
  return (
    <>
      <Row label="Cards per marked reply" help={cardsWords(metrics.cardsPerMarkedReply)} />
      <Row label="Approval rate" help={approvalWords(metrics.approval)} />
      <Row label="False positives" help={falsePositiveWords(metrics.falsePositives)} />
      <Row label="Time on a card" help={dwellWords(metrics.dwell)} />
      <Row label="Repeat asks" help={repeatWords(metrics.repeatAsks)} />
      {metrics.notes.map((note) => (
        <p key={note} className="px-4 py-2.5 text-sm text-muted-foreground">
          {note}
        </p>
      ))}
    </>
  );
}
