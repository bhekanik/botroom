import { expect, test } from 'vitest';
import { pendingReaction } from '@/chat/reaction-recovery';

const target = { entryId: '7', messageIndex: 0 };
const input = { target, expectedRevision: 3, emoji: 'next', operationId: 'pick' };
const saved = {
  target,
  revision: 3,
  reactions: [
    { emoji: 'previous', count: 2, mine: true },
    { emoji: 'next', count: 1, mine: false },
  ],
};

test('a pending reaction changes only my contribution and preserves the saved state', () => {
  const next = pendingReaction(saved, input);
  expect(next.reactions).toEqual([
    { emoji: 'previous', count: 1, mine: false },
    { emoji: 'next', count: 2, mine: true },
  ]);
  expect(pendingReaction(next, input)).toEqual(next);
  expect(pendingReaction(saved, { ...input, emoji: null }).reactions).toEqual([
    { emoji: 'previous', count: 1, mine: false },
    { emoji: 'next', count: 1, mine: false },
  ]);
  expect(saved.reactions[0]).toEqual({ emoji: 'previous', count: 2, mine: true });
});

test('a choice made against an older revision or another message cannot apply twice', () => {
  const received = { ...saved, revision: 4 };
  const sibling = { ...saved, target: { ...target, messageIndex: 1 } };
  expect(pendingReaction(received, input)).toBe(received);
  expect(pendingReaction(sibling, input)).toBe(sibling);
  const empty = { target, revision: 3, reactions: [] };
  const added = pendingReaction(empty, input);
  expect(added.reactions).toEqual([{ emoji: 'next', count: 1, mine: true }]);
  expect(pendingReaction(added, { ...input, emoji: null })).toEqual(empty);
});
