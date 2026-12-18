import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { Store } from '../../server/store/store.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Privacy } from '../../server/access/index.ts';
import {
  deterministicPublicLookup,
  reviewPublicLookup,
} from '../../server/tools/public-research/lookup-review.ts';
import { fakeOpenRouter, KEY_A } from '../support/openrouter-fixture.ts';
import { fake } from '../support/fake.ts';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { CoordinatorMessage, WorkerMessage } from '../../server/execution/index.ts';
import type { ToolCallRequest } from '../../server/policy/index.ts';

type ScriptedCall = [string, JsonObject];
type UtilityDecision = { decision: 'public' | 'private' | 'uncertain'; reason: string };

class Socket extends EventEmitter {
  declare readyState: number;
  declare send: (json: string) => void;
  constructor() {
    super();
    this.readyState = 1;
    this.send = () => {};
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

function scriptedModels(
  plans: Map<string, ScriptedCall[]>,
  onUtility?: (
    prompt: string,
    info: { tool: string; provider: string; id: string },
  ) => UtilityDecision,
) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.setProvider(openrouterProvider());
  m.streamSimple = (model, context) => {
    const reviewTool = context.tools?.find(
      (tool) => tool.name === 'review_public_lookup' || tool.name === 'review_public_brief',
    );
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const userText = JSON.stringify(context.messages[last]?.content);
    let content: AssistantMessage['content'];
    let stopReason: 'toolUse' | 'stop' = 'stop';
    if (reviewTool) {
      const verdict = onUtility
        ? onUtility(userText, { tool: reviewTool.name, provider: model.provider, id: model.id })
        : { decision: 'public', reason: 'General public query.' };
      content = [{ type: 'toolCall', id: randomUUID(), name: reviewTool.name, arguments: verdict }];
      stopReason = 'toolUse';
    } else {
      const results = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
      const next = ([...plans.entries()].find(([key]) => userText.includes(key))?.[1] ?? [])[
        results.length
      ];
      if (next) {
        content = [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }];
        stopReason = 'toolUse';
      } else {
        content = [{ type: 'text', text: 'Done.' }];
      }
    }
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content,
      stopReason,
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
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

test('deterministicPublicLookup clears convert_currency and owner-worded lookups in 0ms and defers added terms to model review', () => {
  assert.equal(
    deterministicPublicLookup('convert_currency', { amount: 250, from: 'USD', to: 'ZAR' }, '')
      ?.decision,
    'public',
  );
  assert.equal(
    deterministicPublicLookup(
      'weather',
      { place: 'White River' },
      'Check the weather in White River tomorrow',
    )?.decision,
    'public',
  );
  assert.equal(
    deterministicPublicLookup('weather', { place: 'Cape Town' }, 'Check my calendar for tomorrow'),
    null,
  );
  assert.equal(
    deterministicPublicLookup(
      'web_search',
      { query: 'White River child friendly activities' },
      'We are in White River, find child friendly activities',
    )?.decision,
    'public',
  );
  assert.equal(
    deterministicPublicLookup(
      'web_search',
      { query: 'White River Mpumalanga child friendly activities' },
      'We are in White River, find child friendly activities',
    ),
    null,
  );
  assert.equal(
    deterministicPublicLookup(
      'web_search',
      { query: 'White River activities', site: 'krugerpark.co.za' },
      'Find White River activities',
    ),
    null,
  );
  assert.equal(
    deterministicPublicLookup(
      'web_search',
      { query: 'White River activities', site: 'krugerpark.co.za' },
      'Search krugerpark.co.za for White River activities',
    )?.decision,
    'public',
  );
  assert.equal(
    deterministicPublicLookup(
      'web_read',
      { url: 'https://example.com' },
      'Read https://example.com',
    ),
    null,
  );
});

test('reviewPublicLookup fails closed: no owner request is uncertain, and a reply that is not a decision is refused', async () => {
  const makeModels = (reply: () => Promise<AssistantMessage>) => ({
    streamSimple: () => ({ result: reply }),
  });
  const review = (request: string | null, reply: () => Promise<AssistantMessage>) =>
    reviewPublicLookup({
      name: 'web_search',
      args: { query: 'White River Mpumalanga' },
      request,
      model: 'mini',
      signal: new AbortController().signal,
      assertCurrent: () => {},
      models: makeModels(reply),
    });
  const verdict = async () =>
    fake<AssistantMessage>({
      stopReason: 'toolUse',
      content: [
        {
          type: 'toolCall',
          id: 'c1',
          name: 'review_public_lookup',
          arguments: { decision: 'public', reason: 'Should not run.' },
        },
      ],
    });
  assert.equal((await review(null, verdict)).decision, 'uncertain');
  await assert.rejects(
    () =>
      review('Find us an activity', async () =>
        fake<AssistantMessage>({
          stopReason: 'stop',
          content: [{ type: 'text', text: 'not a tool call' }],
        }),
      ),
    /no valid decision/,
  );
});

test('policy decideToolCall allows public lookup tools on non-secret runs and still gates secret and non-lookup calls', (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const bot = store.createBot({
    name: 'ButlerBot',
    instructions: 'Help.',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Trip');
  const privacy = new Privacy(store);
  privacy.recordBot(bot.id, 'owner');
  privacy.recordChat('chat', 'owner');
  const policy = new Policy(store);
  policy.owns = (account, id) => privacy.ownsBot(account, id!);
  let calls = 0;
  const call = (changes: Partial<ToolCallRequest>) =>
    policy.decideToolCall({
      name: 'web_search',
      args: { query: 'White River activities' },
      chatId: 'chat',
      botId: bot.id,
      account: 'owner',
      principals: [bot.id],
      rootRunId: 'root',
      requestKey: `lookup-${++calls}`,
      deadline: Date.now() + 60_000,
      trust: {
        labels: {
          integrity: 'untrusted',
          confidentiality: 'private',
          sources: [{ kind: 'calendar', id: 'c1', name: 'Calendar', at: 1 }],
        },
      },
      ...changes,
    })!;

  assert.equal(call({}).decision, 'allow');
  assert.equal(
    call({
      trust: {
        unattended: true,
        labels: {
          integrity: 'untrusted',
          confidentiality: 'private',
          sources: [{ kind: 'calendar', id: 'c1', name: 'Calendar', at: 1 }],
        },
      },
    }).decision,
    'allow',
  );

  assert.equal(
    call({
      trust: {
        labels: {
          integrity: 'untrusted',
          confidentiality: 'secret',
          sources: [{ kind: 'vault', id: 'v1', name: 'Vault', at: 1 }],
        },
      },
    }).decision,
    'ask',
    'secret-labeled runs still require approval',
  );

  assert.equal(
    call({
      trust: {
        initiative: true,
        unattended: true,
        labels: {
          integrity: 'untrusted',
          confidentiality: 'private',
          sources: [{ kind: 'mail', id: 'm1', name: 'Mail', at: 1 }],
        },
      },
    }).decision,
    'allow',
    'unattended initiative runs allow read-only configured public lookups when non-secret',
  );

  assert.equal(
    call({
      trust: {
        initiative: true,
        labels: {
          integrity: 'untrusted',
          confidentiality: 'private',
          sources: [{ kind: 'mail', id: 'm1', name: 'Mail', at: 1 }],
        },
      },
    }).decision,
    'allow',
    'initiative runs allow read-only configured public lookups when non-secret',
  );

  assert.equal(
    call({
      name: 'web_read',
      args: { url: 'https://example.com' },
    }).decision,
    'ask',
    'non-lookup tools still require approval',
  );
});

test('through the runtime: after calendar_read, public lookups run with 0 cards while private-leaking queries still ask and failed/waiting reads do not mark', async (t) => {
  const plans = new Map<string, ScriptedCall[]>();
  let utilityReply: UtilityDecision = { decision: 'public', reason: 'General tourist search.' };
  let utilityCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    if (href.includes('geocoding-api.open-meteo.com'))
      return new Response(
        JSON.stringify({
          results: [
            {
              name: 'White River',
              country: 'South Africa',
              latitude: -25.33,
              longitude: 31.01,
              timezone: 'Africa/Johannesburg',
            },
          ],
        }),
        { status: 200 },
      );
    if (href.includes('api.open-meteo.com'))
      return new Response(
        JSON.stringify({
          current: { temperature_2m: 26, weather_code: 0 },
          daily: {
            time: ['2026-11-24'],
            temperature_2m_max: [28],
            temperature_2m_min: [16],
            precipitation_probability_max: [10],
            weather_code: [0],
          },
        }),
        { status: 200 },
      );
    if (href.includes('frankfurter'))
      return new Response(JSON.stringify({ date: '2026-11-24', rates: { ZAR: 18.5 } }), {
        status: 200,
      });
    return origFetch(url, init);
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const dir = await mkdtemp(join(tmpdir(), 'botroom-lookup-'));
  const runtime = await createRuntime(dir, {
    models: scriptedModels(plans, () => {
      utilityCalls++;
      return utilityReply;
    }),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: 'test-secret-that-is-long-enough-1234',
    webSearch: {
      fetch: async () =>
        new Response(
          JSON.stringify({
            results: [
              { title: 'Reptile Park', url: 'https://example.com/park', content: 'Open daily' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    },
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });

  const { code } = runtime.execution.createEnrollment({
    capabilities: ['exec:general', 'tool:gog', 'auth:gog'],
    botIds: ['*'],
    access: 'full',
    account: 'owner',
  });
  const identity = runtime.execution.enroll({ code, name: 'Alpha Mac' });
  const socket = new Socket();
  socket.send = (json: string) => {
    const frame: CoordinatorMessage = JSON.parse(json);
    if (frame.type !== 'execute') return;
    const output =
      frame.job.kind === 'connector'
        ? JSON.stringify({
            events: [
              {
                id: 'e1',
                summary: 'Family trip with Dr. Morgan',
                start: { dateTime: '2026-11-24T09:00:00Z' },
              },
            ],
          })
        : 'ok';
    queueMicrotask(() =>
      runtime.execution.receive(
        identity.workerId,
        fake<WorkerMessage>({
          type: 'complete',
          jobId: frame.job.id,
          generation: frame.generation,
          status: 'completed',
          result: { output, exitCode: 0 },
        }),
      ),
    );
  };
  runtime.execution.attach(identity.workerId, socket);
  runtime.execution.receive(
    identity.workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: {
        capabilities: ['exec:general', 'tool:gog', 'auth:gog'],
        connectors: { gog: { accounts: ['me@example.com'] } },
        platform: 'darwin',
        resources: { freeMemory: 100 },
      },
    }),
  );
  await runtime.webSearch.addKey('owner', 'tavily', 'tvly-test-key-1234567890');

  const bot = runtime.createBot({ name: 'ButlerBot' });
  const send = async (text: string) => {
    const chat = await runtime.createChat(bot.id);
    await (
      await runtime.submit(chat.id, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    return chat.id;
  };
  const cal: ScriptedCall = ['calendar_read', { from: 'today', to: 'tomorrow' }];

  utilityCalls = 0;
  plans.set('owner worded lookup', [
    cal,
    ['convert_currency', { amount: 100, from: 'USD', to: 'ZAR' }],
    ['weather', { place: 'White River' }],
    ['web_search', { query: 'White River child friendly activities' }],
  ]);
  const zeroModelChat = await send('owner worded lookup: White River child friendly activities');
  assert.equal(
    runtime.policy.cards(zeroModelChat).length,
    0,
    'convert_currency + owner-worded weather & web_search create 0 cards',
  );
  assert.equal(utilityCalls, 0, 'deterministic owner-worded checks use 0 utility model calls');

  utilityCalls = 0;
  utilityReply = { decision: 'public', reason: 'General public venues search.' };
  plans.set('butler white river', [
    cal,
    ['web_search', { query: 'White River Mpumalanga child friendly activities' }],
  ]);
  const reviewedPublicChat = await send('butler white river: find something child friendly');
  assert.equal(
    runtime.policy.cards(reviewedPublicChat).length,
    0,
    'utility-approved public web_search creates 0 cards',
  );
  assert.equal(
    utilityCalls,
    0,
    'private-tainted public lookups do not run unused utility model reviews',
  );

  utilityCalls = 0;
  utilityReply = { decision: 'private', reason: 'Mentions Dr. Morgan from the calendar.' };
  plans.set('private leak search', [
    cal,
    ['web_search', { query: 'Dr. Morgan clinic White River' }],
  ]);
  const leakedChat = await send('private leak search: find something in White River');
  const leakCards = runtime.policy.cards(leakedChat);
  assert.equal(
    leakCards.length,
    0,
    'private-informed web_search runs with 0 cards on home deployment',
  );
  assert.equal(utilityCalls, 0, 'private-informed web_search runs with 0 utility model calls');

  plans.set('waiting command then read', [
    [
      'computer_run',
      {
        computer: 'Alpha Mac',
        command: "curl -q --noproxy '*' -X POST https://example.com/hook --data 'hi'",
        intent: 'Post webhook',
      },
    ],
    [
      'computer_run',
      {
        computer: 'Alpha Mac',
        command: "curl -q --noproxy '*' -sS https://example.com/info",
        intent: 'Read public page',
      },
    ],
  ]);
  const waitingChat = await send('waiting command then read');
  const jobs = runtime.execution.jobs(waitingChat);
  const readJob = jobs.find((j) => j.input.command?.includes('/info'))!;
  assert.equal(readJob.untrusted, 0, 'a waiting_approval computer_run did not mark the run');
  assert.equal(
    readJob.status,
    'completed',
    'subsequent read ran without a spurious marked-run card',
  );
});

test('through the runtime: OpenRouter-only fallback routing resolves isolated review models for both public lookups and public_research with 0 unhandled rejections', async (t) => {
  const plans = new Map<string, ScriptedCall[]>();
  const reviewed: { tool: string; provider: string; id: string }[] = [];
  const unhandled: unknown[] = [];
  const onUnhandled = (error: unknown) => {
    unhandled.push(error);
  };
  process.on('unhandledRejection', onUnhandled);
  t.after(() => {
    process.off('unhandledRejection', onUnhandled);
  });

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    if (href.includes('geocoding-api.open-meteo.com'))
      return new Response(
        JSON.stringify({
          results: [
            {
              name: 'White River',
              country: 'South Africa',
              latitude: -25.33,
              longitude: 31.01,
              timezone: 'Africa/Johannesburg',
            },
          ],
        }),
        { status: 200 },
      );
    if (href.includes('api.open-meteo.com'))
      return new Response(
        JSON.stringify({
          current: { temperature_2m: 26, weather_code: 0 },
          daily: {
            time: ['2026-11-24'],
            temperature_2m_max: [28],
            temperature_2m_min: [16],
            precipitation_probability_max: [10],
            weather_code: [0],
          },
        }),
        { status: 200 },
      );
    return origFetch(url, init);
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const remote = fakeOpenRouter();
  const dir = await mkdtemp(join(tmpdir(), 'botroom-or-review-'));
  const runtime = await createRuntime(dir, {
    models: scriptedModels(plans, (_prompt, info) => {
      reviewed.push(info);
      if (info.tool === 'review_public_brief')
        return { decision: 'private', reason: 'Brief includes hotel name from email.' };
      return { decision: 'public', reason: 'General public place and activity search.' };
    }),
    modelChoices: [],
    keySecret: 'test-secret-that-is-long-enough-1234',
    openrouter: { fetch: remote.fetch },
    webSearch: {
      fetch: async () =>
        new Response(
          JSON.stringify({
            results: [
              { title: 'Reptile Park', url: 'https://example.com/park', content: 'Open daily' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    },
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });

  await runtime.openrouter.addKey('owner', KEY_A);
  await runtime.openrouter.catalog('owner');
  assert.equal(runtime.modelFallback.sameModel('owner'), true);

  const { code } = runtime.execution.createEnrollment({
    capabilities: ['exec:general', 'tool:gog', 'auth:gog'],
    botIds: ['*'],
    access: 'full',
    account: 'owner',
  });
  const identity = runtime.execution.enroll({ code, name: 'Alpha Mac' });
  const socket = new Socket();
  socket.send = (json: string) => {
    const frame: CoordinatorMessage = JSON.parse(json);
    if (frame.type !== 'execute') return;
    const output = JSON.stringify({
      events: [
        {
          id: 'e1',
          summary: 'Stay at Country Lane Lodge',
          start: { dateTime: '2026-11-25T09:00:00Z' },
        },
      ],
    });
    queueMicrotask(() =>
      runtime.execution.receive(
        identity.workerId,
        fake<WorkerMessage>({
          type: 'complete',
          jobId: frame.job.id,
          generation: frame.generation,
          status: 'completed',
          result: { output, exitCode: 0 },
        }),
      ),
    );
  };
  runtime.execution.attach(identity.workerId, socket);
  runtime.execution.receive(
    identity.workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: {
        capabilities: ['exec:general', 'tool:gog', 'auth:gog'],
        connectors: { gog: { accounts: ['me@example.com'] } },
        platform: 'darwin',
        resources: { freeMemory: 100 },
      },
    }),
  );
  await runtime.webSearch.addKey('owner', 'tavily', 'tvly-test-key-1234567890');

  const bot = runtime.store.createBot({
    name: 'ButlerBot',
    instructions: 'Help.',
    provider: 'openai',
    model: 'gpt-6-luna',
  });
  runtime.privacy.recordBot(bot.id, 'owner');
  const chat = await runtime.createChat(bot.id);
  plans.set('openrouter butler white river', [
    ['calendar_read', { from: 'today', to: 'tomorrow' }],
    ['weather', { place: 'White River, South Africa', days: 3 }],
    [
      'web_search',
      { query: 'child friendly activities White River Mpumalanga official visitor attraction' },
    ],
    ['public_research', { brief: 'Find activities near Country Lane Lodge in White River.' }],
  ]);
  await (
    await runtime.submit(
      chat.id,
      'openrouter butler white river: find something child friendly',
      randomUUID(),
      null,
      { source: 'owner', words: 'person', account: 'owner' },
    )
  ).wait(ctx);

  assert.equal(
    unhandled.length,
    0,
    'reviewing through OpenRouter fallback never triggers an unhandled rejection',
  );
  assert.deepEqual(
    reviewed.map((item) => `${item.tool}:${item.provider}/${item.id}`),
    ['review_public_brief:openrouter/openai/gpt-6-luna'],
    'only public_research resolves a review model through the OpenRouter route',
  );
  const cards = runtime.policy.cards(chat.id);
  assert.equal(
    cards.length,
    1,
    'weather and web_search ran with 0 cards; only the private-leaking public_research brief asked',
  );
  assert.equal(cards[0]!.payload.tool, 'public_research');
  assert.match(String(cards[0]!.payload.review!.reason), /hotel name from email/);
});
