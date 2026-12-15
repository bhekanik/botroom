import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createCoreWindows, type CoreBasis } from '../../server/conversation/prompt/core-window.ts';
import { inPromptOrder } from '../../server/conversation/prompt/section-order.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { Runtime } from '../../server/runtime/compose.ts';

type Sections = Record<string, string | null | undefined>;
const sent: Sections[] = [];

function scripted() {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    sent.push((context.messages[0] as { sections?: Sections }).sections ?? {});
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Done.' }],
      stopReason: 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  return models;
}

let lab: Promise<{ dir: string; runtime: Runtime }> | undefined;
const open = () =>
  (lab ??= (async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frozen-core-'));
    const runtime = await createRuntime(dir, {
      models: scripted(),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      dreamGenerate: async () => '{"notes":[],"reason":"none"}',
    });
    return { dir, runtime };
  })());
after(async () => {
  if (!lab) return;
  const { dir, runtime } = await lab;
  await runtime.close();
  await rm(dir, { recursive: true, force: true });
});

async function chatWith(...lines: string[]) {
  const { runtime } = await open();
  const bot = runtime.createBot({ name: `Core ${randomUUID().slice(0, 6)}` }, 'owner');
  const chat = await runtime.createChat(bot.id);
  const added = lines.map((text) => runtime.aboutYou.add('owner', { text, category: 'food' }));
  const say = async () => {
    sent.length = 0;
    await (
      await runtime.submit(chat.id, 'Hello', randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    return sent.find((sections) => 'botroom' in sections)!;
  };
  return { runtime, chat, added, say };
}

const basis = (over: Partial<CoreBasis> = {}): CoreBasis => ({
  account: 'owner',
  prefix: 'p',
  cuts: 0,
  day: '2026-11-25',
  aboutYouUsed: true,
  constraintsAllowed: true,
  aboutYouChanges: 0,
  aboutYouHere: 0,
  rules: '[]',
  ...over,
});

test('a core window keeps its text until one of the published closers happens', () => {
  const windows = createCoreWindows();
  let version = 1;
  const assemble = () => ({ about_you: `v${version}`, constraints: null });
  const at = (ms: number, run: string, now = basis()) =>
    windows.frozen('chat', run, ms, now, assemble).about_you;
  assert.equal(at(0, 'r1'), 'v1');
  version = 2;
  assert.equal(at(1_000, 'r1'), 'v1', 'nothing changed the basis, so the text is reused');
  assert.equal(at(2_000, 'r2', basis({ aboutYouChanges: 0 })), 'v1');
  assert.equal(at(3_000, 'r2', basis({ aboutYouChanges: 1 })), 'v2', 'a removal closes at once');
  version = 3;
  assert.equal(at(4_000, 'r2', basis({ aboutYouChanges: 1, aboutYouHere: 1 })), 'v2');
  assert.equal(
    at(5_000, 'r3', basis({ aboutYouChanges: 1, aboutYouHere: 1 })),
    'v3',
    'a write made in this conversation closes at the next turn',
  );
  version = 4;
  const quiet = 5_000 + 30 * 60_000 - 1;
  assert.equal(at(quiet, 'r3', basis({ aboutYouChanges: 1, aboutYouHere: 1 })), 'v3');
  assert.equal(
    at(quiet + 30 * 60_000, 'r3', basis({ aboutYouChanges: 1, aboutYouHere: 1 })),
    'v4',
    '30 minutes without a request closes the window',
  );
  version = 5;
  const ruled = basis({ aboutYouChanges: 1, aboutYouHere: 1, rules: '["Never email Dana"]' });
  assert.equal(at(quiet + 30 * 60_000, 'r3', ruled), 'v4');
  assert.equal(at(quiet + 30 * 60_000, 'r4', ruled), 'v5', 'a changed rule applies next turn');
  for (const changed of [
    { cuts: 1 },
    { day: '2026-11-26' },
    { prefix: 'q' },
    { account: 'account:other' },
    { aboutYouUsed: false },
    { constraintsAllowed: false },
  ]) {
    windows.frozen('chat', 'r4', 9_000_000, basis(), assemble);
    version++;
    assert.equal(
      windows.frozen('chat', 'r4', 9_000_001, basis(changed), assemble).about_you,
      `v${version}`,
      JSON.stringify(changed),
    );
  }
});

test('windows are per conversation and forget drops one', () => {
  const windows = createCoreWindows();
  let version = 1;
  const assemble = () => ({ about_you: `v${version}`, constraints: null });
  windows.frozen('a', 'r', 0, basis(), assemble);
  version = 2;
  assert.equal(windows.frozen('b', 'r', 0, basis(), assemble).about_you, 'v2');
  assert.equal(windows.frozen('a', 'r', 1, basis(), assemble).about_you, 'v1');
  windows.forget('a');
  assert.equal(windows.frozen('a', 'r', 2, basis(), assemble).about_you, 'v2');
});

test('the prompt order puts the frozen core first and the changing blocks last', () => {
  const shuffled = inPromptOrder({
    recalled_memory: 'm',
    user_requests: 'u',
    extra: 'x',
    constraints: 'c',
    open_work: 'w',
    about_you: 'a',
    responsibility: 'r',
    botroom: 'b',
    autonomy: 'z',
    deferred_tools: 'd',
  });
  assert.deepEqual(Object.keys(shuffled), [
    'botroom',
    'autonomy',
    'deferred_tools',
    'responsibility',
    'about_you',
    'constraints',
    'extra',
    'open_work',
    'user_requests',
    'recalled_memory',
  ]);
});

test(
  'an addition made elsewhere waits for the window; a removal or a write here applies at once or next turn',
  { timeout: 60_000 },
  async () => {
    const { runtime, chat, added, say } = await chatWith('Likes oat milk.', 'Eats no pork.');
    const setup = (action: string, extra = {}) =>
      runtime.interactions.updateSetup({
        botId: chat.botId,
        chatId: chat.id,
        expectedRevision: runtime.interactions.setup(chat.botId)!.revision,
        action,
        ...extra,
      });
    for (const answer of ['Compare primary sources', 'Explain conflicting evidence']) {
      if (runtime.interactions.setup(chat.botId)!.status !== 'active') setup('edit');
      setup('answer', { answer });
      setup('save');
    }
    const parent = await runtime.createChat(runtime.createBot({ name: 'Parent' }, 'owner').id);
    const child = await runtime.createChat(chat.botId, 'Delegated work', parent.id);
    assert.equal((await runtime.snapshot(child.id)).onboarding, null);
    const first = await say();
    assert.match(
      first.responsibility!,
      /Job: Explain conflicting evidence/,
      'the edited setup answer is the responsibility the bot works with',
    );
    assert.match(first.about_you!, /Likes oat milk\./);
    assert.deepEqual(
      Object.keys(first).slice(0, 4),
      ['botroom', 'autonomy', 'responsibility', 'about_you'],
      'the core sits right after the shared contract',
    );

    runtime.aboutYou.add('owner', { text: 'Has a dog named Pip.', category: 'family' });
    const second = await say();
    assert.equal(
      second.about_you,
      first.about_you,
      'an addition from elsewhere is not in the core yet',
    );

    runtime.aboutYou.remove('owner', { id: added[0]!.id, expectedRevision: added[0]!.revision });
    const third = await say();
    assert.doesNotMatch(
      third.about_you!,
      /Likes oat milk\./,
      'a removal applies on the next request',
    );
    assert.match(
      third.about_you!,
      /Has a dog named Pip\./,
      'and the window picks up the waiting addition',
    );

    runtime.aboutYou.remember('owner', {
      text: 'Prefers tea in the morning.',
      chatId: chat.id,
      botId: chat.botId,
    });
    const fourth = await say();
    assert.match(
      fourth.about_you!,
      /Prefers tea in the morning\./,
      'a write made here applies next turn',
    );

    const fresh = await runtime.createChat(chat.botId);
    sent.length = 0;
    await (
      await runtime.submit(fresh.id, 'Hello', randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    assert.match(
      sent.find((sections) => 'botroom' in sections)!.about_you!,
      /Has a dog named Pip\./,
    );
  },
);
