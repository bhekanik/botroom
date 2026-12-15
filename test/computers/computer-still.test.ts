import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Cloud } from '../../server/computers/cloud.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { ComputerProvider, ProviderInfo } from '../../server/computers/index.ts';
import type { ProviderReady } from '../../server/computers/provider.ts';

type Stored = { id: string; state: string; labels?: Record<string, string | undefined> };
type StandInProvider = Omit<ComputerProvider, 'validate' | 'inspect' | 'resume' | 'act'> & {
  states: Map<string | null, Stored>;
  validate(id: string | null, options: { deadline: number }): Promise<ProviderReady | void>;
  inspect(id: string | null): Promise<ProviderInfo | null | undefined>;
  resume(id: string | null): Promise<ProviderInfo | null | undefined>;
  act(): Promise<object>;
};
type Step = { type: string; op: string; [field: string]: unknown };

const jpeg = (fill: number) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, fill)]).toString('base64');

async function fixture(t: TestContext) {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Ada',
    instructions: 'Test',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Ada');
  const answers: object[] = [];
  const provider: StandInProvider = fake<StandInProvider>({
    states: new Map(),
    async list() {
      return [...provider.states.values()];
    },
    async create(options) {
      const info: Stored = { id: 'vm-1', state: 'running', labels: options.labels };
      provider.states.set(info.id, info);
      return info;
    },
    async inspect(id) {
      return provider.states.get(id);
    },
    async validate() {},
    async setTimeout() {},
    async resume(id) {
      return provider.states.get(id);
    },
    async pause() {},
    async snapshot() {
      return { id: 'snap' };
    },
    async act() {
      return answers.shift() ?? { ok: true };
    },
  });
  const cloud = new Cloud(store, {
    provider: provider as ComputerProvider,
    config: {
      enabled: true,
      apiKey: 'test-only-not-real',
      budgetMinutes: 600,
      allowedBots: [bot.id],
    },
  });
  cloud.ownerOf = () => 'owner';
  t.after(async () => {
    await cloud.close();
    store.close();
  });
  const lease = (await cloud.acquire({ chatId: 'chat', requestId: 'one' })) as { jobId: string };
  const step = async (action: Step, answer: object) => {
    answers.push(answer);
    return cloud.act({ chatId: 'chat', jobId: lease.jobId, action });
  };
  return { cloud, bot, step };
}

test('a browse step’s frame becomes the bot’s still, the model’s result holds no image, a refused step’s frame is dropped, and forgetting the bot clears it', async (t) => {
  const f = await fixture(t);
  const first = jpeg(1),
    second = jpeg(2);
  const opened = await f.step(
    { type: 'browse', op: 'open', url: 'https://www.example.com/start' },
    {
      ok: true,
      op: 'open',
      url: 'https://www.example.com/start',
      title: 'Start',
      frame: { mimeType: 'image/jpeg', data: first },
    },
  );
  assert.equal(JSON.stringify(opened).includes(first), false);
  assert.deepEqual(f.cloud.stillFor(f.bot.id), {
    mimeType: 'image/jpeg',
    bytes: Buffer.from(first, 'base64'),
  });
  await f.step(
    { type: 'browse', op: 'read' },
    {
      ok: true,
      op: 'read',
      url: 'https://www.example.com/start',
      title: 'Start',
      text: 'hello',
      frame: { mimeType: 'image/jpeg', data: second },
    },
  );
  await f.step(
    { type: 'browse', op: 'open', url: 'https://www.example.com/blocked' },
    {
      ok: false,
      op: 'open',
      error: 'browse_origin_denied',
      frame: { mimeType: 'image/jpeg', data: first },
    },
  );
  assert.deepEqual(f.cloud.stillFor(f.bot.id)!.bytes, Buffer.from(second, 'base64'));
  await f.cloud.forgetBot(f.bot.id);
  assert.equal(f.cloud.stillFor(f.bot.id), null);
});
