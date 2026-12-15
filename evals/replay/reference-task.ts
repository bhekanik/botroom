import { quietMessages } from '../../server/conversation/index.ts';
import type { ApprovalCard, PiEntry, PiMessage } from '../../server/conversation/index.ts';

export type ReferenceTaskCounts = { cards: number; messages: number; attentionMs: number | null };

export const TARGETS = Object.freeze({ cards: 0, messages: 3, attentionMs: 0 });

const WITHDRAWN = new Set<string | undefined>(['cancelled', 'invalidated']);

const textOf = (content: PiMessage['content']) =>
  (Array.isArray(content) ? content : [])
    .filter((part) => part?.type === 'text')
    .map((part) => part.text ?? '')
    .join('\n');

export function countReferenceTask({
  entries,
  approvals = [],
}: {
  entries: readonly PiEntry[];
  approvals?: readonly ApprovalCard[];
}): ReferenceTaskCounts {
  const quiet = quietMessages(entries, approvals);
  let requestAt: number | null = null,
    messages = 0;
  for (const entry of entries)
    for (const message of entry.model ?? []) {
      if (message?.role === 'user') {
        requestAt = Number.isFinite(message.timestamp) ? message.timestamp! : null;
        messages = 0;
        continue;
      }
      if (message?.role !== 'assistant' || message.errorMessage || quiet.has(message)) continue;
      if (textOf(message.content).trim()) messages += 1;
    }
  if (requestAt === null)
    throw new Error('The conversation has no request from the person to count from.');
  const cards = approvals.filter(
    (card) =>
      Number.isFinite(card.created) && card.created! >= requestAt! && !WITHDRAWN.has(card.status),
  );
  const open = cards.some((card) => card.status === 'pending');
  const settledAt = cards
    .map((card) => card.settled ?? card.updated)
    .filter(Number.isFinite as (at: unknown) => at is number);
  const attentionMs = !cards.length
    ? 0
    : open || !settledAt.length
      ? null
      : Math.max(0, Math.max(...settledAt) - requestAt);
  return { cards: cards.length, messages, attentionMs };
}

export const meetsTargets = (counts: ReferenceTaskCounts) =>
  counts.cards <= TARGETS.cards &&
  counts.messages <= TARGETS.messages &&
  counts.attentionMs === TARGETS.attentionMs;
