import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { Harness, createRegistry } from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { openConversationView } from '../../server/runtime/conversation-view.ts';
import type { TestContext } from 'node:test';
import type { EntryDraft } from '@earendil-works/pi-durable';

async function lab(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'botroom-conversation-view-'));
  const harness = await Harness.open(
    await openNodeSqliteStorage(join(directory, 'pi.sqlite')),
    { models: createModels(), registry: createRegistry() },
    ctx,
  );
  t.after(async () => {
    await harness.close(ctx);
    await rm(directory, { recursive: true, force: true });
  });
  const conversation = await harness.createConversation({ ownership: { kind: 'ownerless' } }, ctx);
  const append = (...drafts: EntryDraft[]) =>
    conversation.commit(async (tx) => {
      const ids = [];
      for (const draft of drafts) ids.push((await tx.appendEntry(conversation.id, draft)).id);
      return ids;
    }, ctx);
  const active = async () => (await conversation.context(ctx)).entries.map((entry) => entry.id);
  return { harness, conversation, append, active };
}

const note: EntryDraft = { kind: 'botroom.note' };
const shown = (view: Awaited<ReturnType<typeof openConversationView>>) =>
  view.value.entries.map((entry) => entry.id);

test('a view keeps the whole active transcript past the window Pi watches', async (t) => {
  const { harness, conversation, append, active } = await lab(t);
  await append(...Array.from({ length: 1500 }, () => note));
  const view = await openConversationView(harness, String(conversation.id));
  t.after(() => view.dispose());
  assert.deepEqual(shown(view), await active());
  for (let round = 0; round < 3; round += 1)
    await append(...Array.from({ length: 400 }, () => note));
  assert.equal(shown(view).length, 2700);
  assert.deepEqual(shown(view), await active());
});

test('a summary replaces what it covers, before and after the view opens', async (t) => {
  const { harness, conversation, append, active } = await lab(t);
  const first = await append(note, note, note);
  await append({ kind: 'pi.compaction', head: first[1]! });
  const view = await openConversationView(harness, String(conversation.id));
  t.after(() => view.dispose());
  assert.deepEqual(shown(view), await active());
  const later = await append(note, note);
  await append({ kind: 'pi.compaction', head: later[1]! }, note);
  assert.equal(shown(view).length, 3);
  assert.deepEqual(shown(view), await active());
  await append({ kind: 'pi.reset', head: 'self' });
  assert.deepEqual(shown(view), await active());
});

test('a listener hears each change until it stops, and one that throws does not end the view', async (t) => {
  const { harness, conversation, append } = await lab(t);
  const view = await openConversationView(harness, String(conversation.id));
  t.mock.method(console, 'error', () => {});
  const heard: number[] = [];
  view.subscribe(() => {
    throw new Error('listener');
  });
  const stop = view.subscribe((value) => heard.push(value.entries.length));
  await append(note);
  await append(note);
  stop();
  await append(note);
  assert.deepEqual(heard, [0, 1, 2]);
  assert.equal(shown(view).length, 3);
  view.dispose();
  await append(note);
  assert.equal(shown(view).length, 3);
});
