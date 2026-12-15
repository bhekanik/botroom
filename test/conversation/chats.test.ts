import test from 'node:test';
import assert from 'node:assert/strict';
import { createChats } from '../../server/conversation/chats.ts';

function fakeDb() {
  return {
    exec: () => {},
  };
}

function harnessFakes(overrides: { toolDefinitions?: Map<string, { name: string }> } = {}) {
  const specs: { agent: Record<string, unknown> }[] = [];
  const toolDefinitions = overrides.toolDefinitions ?? new Map<string, { name: string }>();
  const created = createChats({
    store: {
      db: fakeDb(),
      bot: (id: string) => ({
        id,
        name: id,
        instructions: '',
        provider: 'openai',
        model: 'gpt-5',
      }),
      chat: () => ({ id: 'parent', parentId: null, botId: 'pa', lineage: ['bot'] }),
      addChat: (id: string, botId: string, title: string, parentId: string | null) => ({
        id,
        botId,
        title,
        parentId,
      }),
      setThread: () => {},
      log: () => {},
    } as never,
    privacy: { recordChat: () => {} },
    interactions: { attach: () => {} },
    piStorage: { db: {} as never },
    toolDefinitions: () => toolDefinitions as never,
    harness: {
      conversation: async () => undefined,
      createConversation: async (spec: never) => {
        specs.push(spec as { agent: Record<string, unknown> });
        return { id: `conversation-${specs.length}` };
      },
    },
  });
  return { chats: created, specs, toolDefinitions };
}

test('a task chat starts with the tools it asks for already offered, and with none by default', async () => {
  const definitions = new Map([
    ['work_update', { name: 'work_update' }],
    ['web_read', { name: 'web_read' }],
  ]);
  const { chats, specs } = harnessFakes({ toolDefinitions: definitions });

  await chats.startTaskChat('pa', 'owner', 'Heartbeat (morning): PA', {
    loadTools: ['work_update'],
  });
  assert.deepEqual(specs[0]!.agent.modelTools, { add: [{ name: 'work_update' }] });

  await chats.startTaskChat('pa', 'owner', 'Wake: one item');
  assert.equal(specs[1]!.agent.modelTools, undefined);
});

test('a task chat refuses to start with a tool name that is not registered', async () => {
  const { chats, specs } = harnessFakes();
  await assert.rejects(
    chats.startTaskChat('pa', 'owner', 'Heartbeat (morning): PA', { loadTools: ['work_update'] }),
    /The tool "work_update" is missing/,
  );
  assert.equal(specs.length, 0);
});
