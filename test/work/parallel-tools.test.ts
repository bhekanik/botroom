import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { household, toolResults } from '../support/delegation-fixture.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { TextContent, ToolResultMessage } from '@earendil-works/pi-ai';
import type { ModelCall, Step } from '../support/delegation-fixture.ts';

type Household = Awaited<ReturnType<typeof household>>;
type World = { h: Household; lead: ReturnType<Household['runtime']['createBot']>; mates: string[] };
type Cleanup = () => unknown;

const parsed = (result: ToolResultMessage) => JSON.parse((result.content[0] as TextContent).text);
const delegated = (h: Household, chatId: string) =>
  h.runtime.store.chats().filter((c) => c.parentId === chatId);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanups: Cleanup[] = [];
let shared: Promise<World> | undefined;
const world = () =>
  (shared ??= (async () => {
    const h = await household(
      fake<TestContext>({ after: (cleanup) => cleanups.push(cleanup as Cleanup) }),
    );
    const lead = h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6-sol' });
    const mates = Array.from(
      { length: 8 },
      (_, i) =>
        h.runtime.createBot({ name: `Mate${i + 1}`, provider: 'openai', model: 'gpt-6-astra' })
          .name,
    );
    for (const name of ['PA', 'Chef'])
      h.runtime.createBot({ name, provider: 'openai', model: 'gpt-6-astra' });
    return { h, lead, mates };
  })());
after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});
const isTeammate = (call: ModelCall) => /^Request from bot/.test(call.input);
const taskOf = (input: string) =>
  input.match(/<teammate_request[^>]*>\n([\s\S]*?)\n<\/teammate_request>/)?.[1] ??
  input.split('\n')[1];

function teammates(h: Household, ms: number, lead: (call: ModelCall) => Step | undefined) {
  const seen: {
    open: number;
    peak: number;
    asked: (string | undefined)[];
    starts: number[];
    ends: number[];
  } = { open: 0, peak: 0, asked: [], starts: [], ends: [] };
  h.script.current = (call) => {
    if (isTeammate(call) && call.step === 0) {
      seen.open += 1;
      seen.peak = Math.max(seen.peak, seen.open);
      seen.asked.push(taskOf(call.input));
      seen.starts.push(Date.now());
      return {
        text: `Answer to ${taskOf(call.input)}`,
        wait: sleep(ms).then(() => {
          seen.open -= 1;
          seen.ends.push(Date.now());
        }),
      };
    }
    return lead(call);
  };
  return seen;
}

test('eight message_bot calls in one step run four at a time, each in its own chat, results in call order', async () => {
  const { h, lead, mates: names } = await world();
  const chat = await h.runtime.createChat(lead.id);
  const ms = 1500;
  const seen = teammates(h, ms, (call) =>
    call.step === 0 && /^fan out/.test(call.input)
      ? { tools: names.map((name) => ['message_bot', { bot: name, message: `Task for ${name}` }]) }
      : undefined,
  );
  const started = Date.now();
  assert.equal((await h.send('owner', chat.id, 'fan out')).status, 'done');
  const elapsed = Date.now() - started;
  assert.equal(seen.peak, 4, 'four teammates at once, never more');
  const firstEnd = Math.min(...seen.ends);
  assert.equal(seen.starts.filter((at) => at < firstEnd).length, 4, 'the first batch is four');
  assert.ok(elapsed < 8 * ms, `took ${elapsed} ms, as long as running them one after another`);
  assert.equal(seen.asked.length, 8, 'every teammate ran');
  assert.deepEqual([...seen.asked].sort(), names.map((name) => `Task for ${name}`).sort());
  const results = await toolResults(h, chat.id);
  assert.deepEqual(
    results.map((r) => r.isError),
    Array(8).fill(false),
  );
  assert.deepEqual(
    results.map((r) => parsed(r).bot),
    names,
    'results come back in call order',
  );
  assert.deepEqual(
    results.map((r) => parsed(r).reply),
    names.map((name) => `Answer to Task for ${name}`),
  );
  assert.equal(delegated(h, chat.id).length, 8, 'one chat per teammate');
});

test('two calls to the same teammate in one parallel step share one chat and both get answered, in order', async () => {
  const { h, lead } = await world();
  const chat = await h.runtime.createChat(lead.id);
  const seen = teammates(h, 100, (call) =>
    call.step === 0 && /^go/.test(call.input)
      ? {
          tools: [
            ['message_bot', { bot: 'PA', message: 'Part one' }],
            ['message_bot', { bot: 'Chef', message: 'Dinner' }],
            ['message_bot', { bot: 'PA', message: 'Part two' }],
          ],
        }
      : undefined,
  );
  assert.equal((await h.send('owner', chat.id, 'go')).status, 'done');
  const chats = delegated(h, chat.id);
  assert.equal(
    chats.filter((c) => c.botId === h.runtime.store.bot('PA')!.id).length,
    1,
    'no duplicate chat for PA',
  );
  assert.equal(chats.length, 2);
  const results = await toolResults(h, chat.id);
  assert.deepEqual(
    results.map((r) => r.isError),
    [false, false, false],
    'the second PA message waits for the first reply instead of failing as busy',
  );
  assert.deepEqual(
    results.map((r) => parsed(r).reply),
    ['Answer to Part one', 'Answer to Dinner', 'Answer to Part two'],
  );
  assert.ok(seen.peak >= 2, 'PA and Chef worked at the same time');
});

test('teammates still queued when the person presses Stop are never sent', async () => {
  const { h, lead, mates } = await world();
  const names = mates.slice(0, 6);
  const chat = await h.runtime.createChat(lead.id);
  const asked: (string | undefined)[] = [];
  let fourHanging!: (value: void) => void;
  const full = new Promise<void>((resolve) => {
    fourHanging = resolve;
  });
  h.script.hanging = () => {
    if (asked.length === 4) fourHanging();
  };
  h.script.current = (call) => {
    if (isTeammate(call)) {
      asked.push(taskOf(call.input));
      return { hang: true };
    }
    return call.step === 0 && /^fan out/.test(call.input)
      ? { tools: names.map((name) => ['message_bot', { bot: name, message: `Task for ${name}` }]) }
      : undefined;
  };
  const sending = h.send('owner', chat.id, 'fan out');
  await full;
  await h.runtime.stop(chat.id);
  await sending.catch(() => {});
  await sleep(200);
  assert.equal(asked.length, 4, 'the two queued teammates were not asked');
  assert.equal(delegated(h, chat.id).length, 4, 'and got no chat');
  delete h.script.hanging;
});
