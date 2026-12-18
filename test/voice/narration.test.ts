import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ProviderKeys } from '../../server/vault/provider-keys.ts';
import { Costs } from '../../server/spend/costs.ts';
import { Voice } from '../../server/voice/voice.ts';
import { formatTextForCaramel, stripCaramelAnnotations } from '../../server/voice/caramel-text.ts';
import {
  hasRawSyntaxLeak,
  narrationSystemPrompt,
  parseNarrationResponse,
  prepareSpokenNarration,
} from '../../server/voice/index.ts';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Privacy } from '../../server/access/index.ts';
import { CostBudgets } from '../../server/spend/cost-budgets.ts';
import { createHttpApp } from '../../server/http/app.ts';
import { createSettingsApplications } from '../../server/application/settings-adapter.ts';
import { fake } from '../support/fake.ts';
import type { HttpRuntime } from '../../server/entry/index.ts';

const SECRET = 'test-secret-that-is-long-enough-1234';

test('plain prose bypasses the LLM and normalizes URLs and units', async () => {
  let calls = 0;
  const prepared = await prepareSpokenNarration(
    'Dr. Smith confirmed the call at 14:30. See https://docs.botroom.app/guides/voice. Latency was 100 ms.',
    {
      adapt: async () => {
        calls++;
        return {};
      },
    },
  );
  assert.equal(calls, 0);
  assert.equal(prepared.mode, 'passthrough');
  assert.equal(prepared.specialBlocks, 0);
  assert.match(prepared.text, /link to docs\.botroom\.app/);
  assert.match(prepared.text, /100 milliseconds/);
  assert.ok(!prepared.text.includes('https://'));
});

test('deterministic fallback narrates tables with column count, headers, row labels, and blanks', async () => {
  const markdown = [
    '| Provider | Latency | Cost |',
    '|---|---|---|',
    '| Kokoro | 0.4 s | $0 |',
    '| Deepgram | 0.6 s | — |',
  ].join('\n');
  const prepared = await prepareSpokenNarration(markdown);
  assert.equal(prepared.mode, 'deterministic');
  assert.equal(prepared.specialBlocks, 1);
  assert.match(prepared.text, /3-column table/i);
  assert.match(prepared.text, /Provider, Latency, and Cost/);
  assert.match(prepared.text, /Row 1: Provider is Kokoro, Latency is 0\.4 seconds, Cost is \$0\./);
  assert.match(
    prepared.text,
    /Row 2: Provider is Deepgram, Latency is 0\.6 seconds, Cost is not specified\./,
  );
});

test('deterministic fallback explains code and cleans dense inline syntax without leaking raw punctuation', async () => {
  const markdown = [
    'Use `fn(x: Record<string, number>) => { return x?.total ?? 0; }` when summing.',
    '',
    '```rust',
    'pub fn retry_delay(attempt: u32, base_ms: u64) -> u64 {',
    '    base_ms * (1u64 << attempt.min(6))',
    '}',
    '```',
  ].join('\n');
  const prepared = await prepareSpokenNarration(markdown);
  assert.equal(hasRawSyntaxLeak(prepared.text), false);
  assert.ok(!prepared.text.includes('Code block skipped.'));
  assert.match(prepared.text, /Rust/i);
  assert.match(prepared.text, /retry delay/i);
});

test('LLM adapter adapts special blocks only and validator rejects raw syntax leakage', async () => {
  let seenBlocks: string[] = [];
  const markdown = [
    'Before the code.',
    '',
    '```typescript',
    'export function double(n: number) { return n * 2; }',
    '```',
    '',
    'After the code.',
  ].join('\n');
  const good = await prepareSpokenNarration(markdown, {
    adapt: async ({ blocks }) => {
      seenBlocks = blocks.map((b) => b.id);
      return {
        [blocks[0]!.id]:
          'Here is a TypeScript helper named double that takes a number and returns twice its value.',
      };
    },
  });
  assert.equal(seenBlocks.length, 1);
  assert.equal(good.mode, 'llm');
  assert.match(good.text, /Before the code\./);
  assert.match(good.text, /named double that takes a number/);
  assert.match(good.text, /After the code\./);

  const leaked = await prepareSpokenNarration(markdown, {
    adapt: async ({ blocks }) => ({
      [blocks[0]!.id]: 'export function double(n: number) => { return n * 2; }',
    }),
  });
  assert.equal(leaked.mode, 'deterministic');
  assert.equal(hasRawSyntaxLeak(leaked.text), false);
});

test('parseNarrationResponse parses bare JSON and fenced JSON blocks', () => {
  const parsed = parseNarrationResponse(
    '```json\n{"blocks":[{"id":"b1","spoken":"A clear spoken explanation."}]}\n```',
  );
  assert.deepEqual(parsed, { b1: 'A clear spoken explanation.' });
});

test('Voice.prepareNarration caches per account and POST /api/v1/voice/prepare enforces context and chat scope', async () => {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  const bot = store.createBot({
    name: 'Test',
    instructions: 'Test',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Test');
  const privacy = new Privacy(store);
  privacy.recordBot(bot.id, 'account:a');
  privacy.recordChat('chat', 'account:a');
  privacy.migrate();

  let adapterCalls = 0;
  const voice = new Voice({
    db: store.db,
    keys: new ProviderKeys(store.db, SECRET),
    costs: new Costs(store.db),
    narrationResolver:
      () =>
      async ({ blocks }) => {
        adapterCalls++;
        return Object.fromEntries(
          blocks.map((b) => [b.id, 'A spoken table summary with all column values.']),
        );
      },
  });

  const runtime = fake<Omit<HttpRuntime, 'voice'> & { voice: Voice; models: unknown }>({
    store,
    execution,
    privacy,
    voice,
    costs: voice.costs,
    budgets: new CostBudgets(store.db),
    models: [],
    snapshot: async () => ({}),
  });
  const settings = createSettingsApplications({
    runtime,
    privacy,
    assertPrincipal: async () => {},
    trustOf: () =>
      fake<ReturnType<Parameters<typeof createSettingsApplications>[0]['trustOf']>>({}),
  });
  const app = createHttpApp(
    fake<Parameters<typeof createHttpApp>[0]>({
      position: (() => undefined) as unknown as () => null,
      ...settings,
    }),
  );

  const post = (who: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.fetch(
      new Request(`http://127.0.0.1${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      }),
      { principal: { account: `account:${who}`, accountId: who, context: 'ctx' } },
    ) as Promise<Response>;

  const markdown = '| Item | Price |\n|---|---|\n| Book | £12 |';
  const noCtx = await post('a', '/api/v1/voice/prepare', { text: markdown });
  assert.equal(noCtx.status, 409);

  const first = await post(
    'a',
    '/api/v1/voice/prepare?chat=chat',
    { text: markdown },
    { 'x-botroom-context': 'ctx' },
  );
  assert.equal(first.status, 200);
  const firstBody = (await first.json()) as {
    data: { mode: string; cached: boolean; text: string; specialBlocks: number };
  };
  assert.equal(firstBody.data.mode, 'llm');
  assert.equal(firstBody.data.cached, false);
  assert.equal(firstBody.data.specialBlocks, 1);
  assert.equal(adapterCalls, 1);

  const second = await post(
    'a',
    '/api/v1/voice/prepare?chat=chat',
    { text: markdown },
    { 'x-botroom-context': 'ctx' },
  );
  const secondBody = (await second.json()) as { data: { cached: boolean } };
  assert.equal(secondBody.data.cached, true);
  assert.equal(adapterCalls, 1);

  const otherAccount = await post(
    'b',
    '/api/v1/voice/prepare',
    { text: markdown },
    { 'x-botroom-context': 'ctx' },
  );
  assert.equal(otherAccount.status, 200);
  assert.equal(adapterCalls, 2);

  const hiddenChat = await post(
    'b',
    '/api/v1/voice/prepare?chat=chat',
    { text: markdown },
    { 'x-botroom-context': 'ctx' },
  );
  assert.equal(hiddenChat.status, 404);

  execution.close();
  store.close();
});

test('caramel-text formats pauses and numeric units and strips tags cleanly for fallback models', () => {
  const formatted = formatTextForCaramel(
    'Release v2.1.4 shipped at 140-160 ms.\n\nMemory sits at 2.39 GB and 10.2% usage.\nNext line runs 24/7 on 2026-12-18.',
  );
  assert.equal(
    formatted,
    'Release version 2 point 1 point 4 shipped at 140 to 160 milliseconds. <p:500> Memory sits at 2.39 gigabytes and 10.2 percent usage. <p:200> Next line runs 24 7 on 2026-12-18.',
  );

  const deduped = formatTextForCaramel('<p:200> Hello <p:200> <p:900>\n\nWorld <p:500>');
  assert.equal(deduped, 'Hello <p:900> World');

  const stripped = stripCaramelAnnotations('Row 1 <p:200>, fast. <p:500> Row 2: ready. <p:900>');
  assert.equal(stripped, 'Row 1, fast. Row 2: ready.');
});

test('prepareSpokenNarration teaches Caramel-2 pauses only when target is caramel', async () => {
  const markdown = '| Engine | Speed |\n|---|---|\n| Caramel | 140 ms |\n| Kokoro | 340 ms |';
  let seenCaramelPrompt = '';
  const caramelPrepared = await prepareSpokenNarration(markdown, {
    target: 'caramel',
    adapt: async ({ systemPrompt, blocks }) => {
      seenCaramelPrompt = systemPrompt;
      return Object.fromEntries(
        blocks.map((b) => [
          b.id,
          'Two engines compared. <p:500> Caramel takes 140 milliseconds. <p:200> Kokoro takes 340 milliseconds.',
        ]),
      );
    },
  });
  assert.match(seenCaramelPrompt, /Caramel-2/);
  assert.match(seenCaramelPrompt, /<p:500>/);
  assert.equal(caramelPrepared.mode, 'llm');
  assert.match(caramelPrepared.text, /<p:500>/);

  const rejectedOtherTag = await prepareSpokenNarration(markdown, {
    target: 'caramel',
    adapt: async ({ blocks }) =>
      Object.fromEntries(blocks.map((b) => [b.id, 'Bad <script>alert(1)</script> output.'])),
  });
  assert.equal(rejectedOtherTag.mode, 'deterministic');

  const defaultPrepared = await prepareSpokenNarration(markdown, {
    target: 'default',
    adapt: async ({ systemPrompt, blocks }) => {
      assert.equal(systemPrompt, narrationSystemPrompt('default'));
      return Object.fromEntries(
        blocks.map((b) => [b.id, 'Two engines compared. <p:500> Caramel takes 140 milliseconds.']),
      );
    },
  });
  assert.equal(defaultPrepared.mode, 'deterministic');
  assert.ok(!defaultPrepared.text.includes('<p:500>'));
});
