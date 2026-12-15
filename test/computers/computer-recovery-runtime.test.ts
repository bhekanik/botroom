import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { ComputerProvider, ProviderInfo } from '../../server/computers/index.ts';
import type { ProviderReady } from '../../server/computers/provider.ts';

type Stored = {
  id: string;
  hostId: string;
  state: string;
  labels?: Record<string, string | undefined>;
};
type StandInProvider = Omit<ComputerProvider, 'validate' | 'inspect'> & {
  validate(id: string | null, options: { deadline: number }): Promise<ProviderReady | void>;
  inspect(id: string | null): Promise<ProviderInfo | null | undefined>;
};

test(
  'an offline computer resumes its original request after restart without repeating allocation or waking a stopped request',
  { timeout: 20000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'computer-recovery-'));
    let online = false,
      created = 0;
    const computers = new Map<string | null, Stored>();
    const provider = fake<StandInProvider>({
      configured: () => true,
      persistentComputers: true,
      hosts: () =>
        online
          ? [
              {
                id: 'fixture-host',
                inventory: { capabilities: ['computer:host', 'computer:persistent'] },
              },
            ]
          : [],
      async place() {
        if (!online)
          throw Object.assign(new Error('computer_host_unavailable'), {
            code: 'computer_host_unavailable',
            definitive: true,
            reason: 'The fixture computer is offline.',
          });
        return { hostId: 'fixture-host', skipped: [] };
      },
      async list() {
        return [...computers.values()];
      },
      async create(options) {
        const computer: Stored = {
          id: `fixture-host/${++created}`,
          hostId: 'fixture-host',
          state: 'running',
          labels: options.labels,
        };
        computers.set(computer.id, computer);
        return computer;
      },
      async inspect(id) {
        return computers.get(id);
      },
      async setTimeout() {},
      async validate() {},
      async pause(id) {
        computers.get(id)!.state = 'paused';
      },
      async resume(id) {
        computers.get(id)!.state = 'running';
        return computers.get(id)!;
      },
    });
    const models = createModels();
    models.setProvider(openaiProvider());
    models.streamSimple = (model, context) => {
      const last = context.messages.findLastIndex((message) => message.role === 'user');
      const result = context.messages
        .slice(last + 1)
        .find((message) => message.role === 'toolResult' && message.toolName === 'cloud_acquire');
      const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: result
          ? [
              {
                type: 'text',
                text: JSON.stringify(result).includes('leased')
                  ? 'The computer is ready.'
                  : 'The computer is offline.',
              },
            ]
          : [
              {
                type: 'toolCall',
                id: randomUUID(),
                name: 'cloud_acquire',
                arguments: { requestKey: 'original' },
              },
            ],
        stopReason: result ? 'stop' : 'toolUse',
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
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
      return stream;
    };
    const boot = () =>
      createRuntime(dir, {
        models,
        modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
        cloudProvider: provider as ComputerProvider,
        cloudConfig: { enabled: true, budgetMinutes: 100 },
      });
    let runtime = await boot();
    t.after(async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot(
      { name: 'Computer fixture', instructions: 'Use your computer.' },
      'owner',
    );
    const chat = await runtime.desks.ensure(bot.id, 'owner');
    const until = async (predicate: () => unknown) => {
      const end = Date.now() + 8000;
      while (!predicate()) {
        assert.ok(Date.now() < end, 'computer recovery did not finish');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    await runtime.submit(chat.id, 'Use your computer.', 'computer-original', null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    });
    await until(() => runtime.store.latestRun(chat.id)?.status === 'completed');
    const original = runtime.store.latestRun(chat.id)!;
    assert.equal(
      (
        runtime.store.db
          .prepare('SELECT COUNT(*) AS n FROM cloud_bindings WHERE rootId=?')
          .get(original.id) as { n: number }
      ).n,
      1,
    );
    assert.match(
      JSON.stringify((await runtime.transcript(chat.id)).entries),
      /The fixture computer is offline/,
    );
    assert.equal(
      (
        runtime.store.db
          .prepare(
            "SELECT COUNT(*) AS n FROM action_continuations WHERE kind='blocked' AND rootRunId=? AND status='pending'",
          )
          .get(original.id) as { n: number }
      ).n,
      1,
    );
    assert.equal(created, 0);
    await runtime.close();
    runtime = await boot();
    online = true;
    await until(() =>
      runtime.store.db
        .prepare(
          "SELECT 1 FROM action_continuations WHERE kind='blocked' AND rootRunId=? AND status='delivered'",
        )
        .get(original.id),
    );
    await until(() => runtime.store.latestRun(chat.id)?.status === 'completed');
    assert.equal(runtime.store.latestRun(chat.id)!.rootRunId, original.id);
    assert.equal(created, 1);
    assert.equal(
      (
        runtime.store.db
          .prepare('SELECT COUNT(*) AS n FROM cloud_bindings WHERE rootId=?')
          .get(original.id) as { n: number }
      ).n,
      1,
    );
    const replies = (await runtime.transcript(chat.id)).entries
      .flatMap((entry) => entry.model ?? [])
      .filter((message) => message.role === 'assistant');
    assert.match(JSON.stringify(replies), /The computer is ready\./);
    online = false;
    const otherBot = runtime.createBot(
      { name: 'Offline stop', instructions: 'Use your computer.' },
      'owner',
    );
    const otherChat = await runtime.desks.ensure(otherBot.id, 'owner');
    await runtime.submit(otherChat.id, 'Use your computer.', 'computer-stop', null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    });
    await until(() => runtime.store.latestRun(otherChat.id)?.status === 'completed');
    const blocked = runtime.store.latestRun(otherChat.id)!;
    assert.equal(
      (
        runtime.store.db
          .prepare(
            "SELECT COUNT(*) AS n FROM action_continuations WHERE kind='blocked' AND rootRunId=? AND status='pending'",
          )
          .get(blocked.id) as { n: number }
      ).n,
      1,
    );
    await runtime.stop(otherChat.id);
    online = true;
    await until(
      () =>
        !runtime.store.db
          .prepare(
            "SELECT 1 FROM action_continuations WHERE kind='blocked' AND rootRunId=? AND status IN ('pending','submitting')",
          )
          .get(blocked.id),
    );
    assert.equal(
      (
        runtime.store.db
          .prepare('SELECT COUNT(*) AS n FROM runs WHERE rootRunId=?')
          .get(blocked.id) as { n: number }
      ).n,
      1,
    );
    assert.equal(created, 1);
  },
);
