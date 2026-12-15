import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRecall } from '../../server/memory/recall.ts';
import { fake } from '../support/fake.ts';
import type { ChatRow, Store } from '../../server/store/index.ts';
import type { Knowledge } from '../../server/memory/index.ts';
import type { PiEntry } from '../../server/memory/pi-entry.ts';

test('a source the window drops after it was found is refused with a worded reason', async () => {
  const chat = fake<ChatRow>({ id: 'chat', botId: 'bot', lineage: [] });
  const entry = fake<PiEntry>({
    id: 7,
    model: [{ role: 'user', content: 'Mum is allergic to shellfish.', timestamp: 1 }],
  });
  const windows = [[entry], []];
  const { recallSource } = createRecall({
    store: fake<Store>({ chat: () => chat, thread: () => null }),
    monitor: async () => ({ entries: windows.shift() ?? [] }),
    privacy: { chatAudience: () => new Set(['owner']), canSeeChat: () => true },
    citations: {
      original: () => null,
      missing: () => ({ message: 'it is no longer in the conversation.' }),
    },
    knowledge: fake<Knowledge>({
      read: () => ({ sources: [{ chatId: 'chat', entryId: 7 }], citation: 'note' }),
    }),
    policy: { decide: () => ({ decision: 'allow' }) },
  });
  await assert.rejects(
    recallSource(chat, 'note', { chatId: 'chat', entryId: 7 }),
    /^Error: Source entry not found; it is no longer in the conversation\.$/,
  );
});
