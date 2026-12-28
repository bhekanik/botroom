import type { Row } from '@/transcript';
import { UserBubble } from './MessageRows';

export function QueuedSteeringMessage({
  row,
  botName,
}: {
  row: Extract<Row, { kind: 'queued-user' }>;
  botName: string;
}) {
  return (
    <article
      data-sent-message={row.key}
      aria-label="Your queued message"
      className="flex flex-col items-end gap-1 pt-3"
    >
      <UserBubble text={row.text} replyTo={row.replyTo} botName={botName} />
      <p className="min-h-12 pr-1 text-xs text-muted-foreground pointer-coarse:min-h-16">
        Sent · the bot will read this next
      </p>
    </article>
  );
}
