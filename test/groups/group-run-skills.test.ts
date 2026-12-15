import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import {
  WITHHELD_SKILL_RESULT,
  withholdSkillText,
} from '../../server/conversation/prompt/group-skill-privacy.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { untimed } from '../fixtures/untimed.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage, JsonObject, ToolResultMessage } from '@earendil-works/pi-ai';

import type { Access } from '../../server/access/index.ts';

type Step = [string, JsonObject];
type Call = { input: string; system: string; results: ToolResultMessage[]; raw: string };
type Thread = Parameters<typeof withholdSkillText>[0];
type Sent = { role: string; content: { type: string; id: string }[]; toolCallId: string };

const B = 'account:b-account';

function models(
  plans: Map<string, Step[]>,
  calls: Call[],
  thoughts: Map<string, string> = new Map(),
) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const messages = untimed(context.messages);
    const last = messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(messages[last]?.content);
    const results = messages
      .slice(last + 1)
      .filter((x) => x.role === 'toolResult') as ToolResultMessage[];
    const current = messages.findLast((x) => x.role === 'system');
    const system = [
      context.systemPrompt ?? '',
      current ? JSON.stringify([current.content, current.sections]) : '',
    ].join('\n');
    calls.push({ input, system, results, raw: JSON.stringify(context) });
    const step = ([...plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [])[
      results.length
    ];
    const thought = [...thoughts.entries()].find(([key]) => input.includes(key))?.[1];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [
        ...(thought ? [{ type: 'thinking' as const, thinking: thought }] : []),
        ...(step
          ? [{ type: 'toolCall' as const, id: randomUUID(), name: step[0], arguments: step[1] }]
          : [{ type: 'text' as const, text: 'Done.' }]),
      ],
      stopReason: step ? 'toolUse' : 'stop',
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

async function setup(t: TestContext) {
  const plans = new Map<string, Step[]>(),
    calls: Call[] = [],
    thoughts = new Map<string, string>(),
    dir = await mkdtemp(join(tmpdir(), 'botroom-group-run-skills-'));
  const runtime = await createRuntime(dir, {
    models: models(plans, calls, thoughts),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account'],
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
    people: () => [
      { key: 'owner', name: 'BK' },
      { key: B, name: 'Naledi' },
    ],
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const call = async (who: string, path: string, body: unknown) => {
    const res = await viaV1(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-account': who },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  return { runtime, plans, calls, thoughts, call };
}

async function finished(calls: Call[], key: string, steps: number) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const turn = calls.filter((c) => c.input.includes(key));
    if (turn.some((c) => c.results.length === steps)) return turn;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail(`the group run for "${key}" did not finish`);
}
const resultsOf = (turn: Call[]) =>
  turn.at(-1)!.results.map((r) => ({ text: JSON.stringify(r.content), failed: !!r.isError }));

test("in one group, each asker's run offers and loads the built-in skills and their own skills, and refuses the other member's", async (t) => {
  const { runtime, plans, calls, call } = await setup(t);
  const bot = runtime.createBot({ name: 'Helper' });
  runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(bot.id, B, Date.now());
  const skill = (who: string, actionId: string, name: string, body: string) =>
    call(who, '/api/v1/skills/mine', { actionId, name, description: `Use for ${name}.`, body });
  assert.equal((await skill('bk', 'group-skill-bk-1', 'Bk Trips', 'BK_TRIPS_BODY')).status, 201);
  assert.equal(
    (await skill('b-account', 'group-skill-b-1', 'Naledi Gifts', 'NALEDI_GIFTS_BODY')).status,
    201,
  );

  const made = await call('bk', '/api/groups', {
    name: 'Household',
    people: [B],
    botIds: [bot.id],
    persistent: true,
    actionId: 'group-skill-room-1',
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));

  plans.set('naledi asks', [
    ['skill_load', { id: 'evidence-research' }],
    ['skill_load', { id: 'user:naledi-gifts' }],
    ['skill_load', { id: 'user:bk-trips' }],
  ]);
  plans.set('bk asks', [
    ['skill_load', { id: 'evidence-research' }],
    ['skill_load', { id: 'user:bk-trips' }],
    ['skill_load', { id: 'user:naledi-gifts' }],
  ]);

  const first = await call('bk', '/api/groups/message', {
    groupId: made.body.id,
    content: '@Helper bk asks',
    requestId: 'group-skill-m1',
  });
  assert.equal(first.status, 202, JSON.stringify(first.body));
  const bk = await finished(calls, 'bk asks', 3);
  assert.match(bk[0]!.system, /evidence-research/, 'the built-in skills are offered');
  assert.match(bk[0]!.system, /user:bk-trips/, "the asker's own skill is offered");
  assert.doesNotMatch(
    bk[0]!.system,
    /user:naledi-gifts|Naledi Gifts/,
    "another member's skill is not offered",
  );
  const [bkBuiltIn, bkOwn, bkOther] = resultsOf(bk);
  assert.equal(bkBuiltIn!.failed, false);
  assert.match(bkBuiltIn!.text, /Evidence-led research/);
  assert.equal(bkOwn!.failed, false);
  assert.match(bkOwn!.text, /BK_TRIPS_BODY/);
  assert.equal(bkOther!.failed, true);
  assert.doesNotMatch(bkOther!.text, /NALEDI_GIFTS_BODY/);

  const second = await call('b-account', '/api/groups/message', {
    groupId: made.body.id,
    content: '@Helper naledi asks',
    requestId: 'group-skill-m2',
  });
  assert.equal(second.status, 202, JSON.stringify(second.body));
  const naledi = await finished(calls, 'naledi asks', 3);
  assert.match(naledi[0]!.system, /evidence-research/);
  assert.match(naledi[0]!.system, /user:naledi-gifts/);
  assert.doesNotMatch(naledi[0]!.system, /user:bk-trips|Bk Trips/);
  const [nalediBuiltIn, nalediOwn, nalediOther] = resultsOf(naledi);
  assert.equal(nalediBuiltIn!.failed, false);
  assert.match(nalediBuiltIn!.text, /Evidence-led research/);
  assert.equal(nalediOwn!.failed, false);
  assert.match(nalediOwn!.text, /NALEDI_GIFTS_BODY/);
  assert.equal(nalediOther!.failed, true);
  assert.doesNotMatch(nalediOther!.text, /BK_TRIPS_BODY/);
});

const BK_TRACE =
  /BK_TRIPS_BODY|BK_TRIPS_FILE_TEXT|BK_THOUGHT|Bk Trips|bk-trips|references\/tips\.md/;
const NALEDI_TRACE = /NALEDI_GIFTS_BODY|Naledi Gifts|naledi-gifts/;

async function room(t: TestContext) {
  const h = await setup(t);
  const bot = h.runtime.createBot({ name: 'Helper' });
  h.runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(bot.id, B, Date.now());
  assert.equal(
    (
      await h.call('bk', '/api/v1/skills/mine', {
        actionId: 'privacy-skill-bk-1',
        name: 'Bk Trips',
        description: 'Use for Bk Trips.',
        body: 'BK_TRIPS_BODY',
        files: [{ path: 'references/tips.md', text: 'BK_TRIPS_FILE_TEXT' }],
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await h.call('b-account', '/api/v1/skills/mine', {
        actionId: 'privacy-skill-b-1',
        name: 'Naledi Gifts',
        description: 'Use for Naledi Gifts.',
        body: 'NALEDI_GIFTS_BODY',
      })
    ).status,
    201,
  );
  const made = await h.call('bk', '/api/groups', {
    name: 'Household',
    people: [B],
    botIds: [bot.id],
    persistent: true,
    actionId: 'privacy-room-1',
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  h.plans.set('bk again', []);
  h.plans.set('naledi asks', [['skill_load', { id: 'user:naledi-gifts' }]]);
  h.plans.set('bk asks', [
    ['skill_load', { id: 'evidence-research' }],
    ['skill_load', { id: 'user:bk-trips' }],
    ['skill_file', { skill: 'user:bk-trips', path: 'references/tips.md' }],
  ]);
  h.thoughts.set('bk asks', 'BK_THOUGHT about Bk Trips');
  const say = async (who: string, content: string, requestId: string, steps: number) => {
    const sent = await h.call(who, '/api/groups/message', {
      groupId: made.body.id,
      content: `@Helper ${content}`,
      requestId,
    });
    assert.equal(sent.status, 202, JSON.stringify(sent.body));
    const turn = await finished(h.calls, content, steps);
    const chatId = h.runtime.groups.backingChat(made.body.id, bot.id)!;
    const deadline = Date.now() + 8000;
    while (h.runtime.store.run(chatId) && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(!h.runtime.store.run(chatId), 'the run ended');
    return { turn, chatId };
  };
  return { ...h, bot, say };
}

function assertPaired(raw: string) {
  const messages = JSON.parse(raw).messages;
  const calls = messages
    .filter((m: Sent) => m.role === 'assistant' && Array.isArray(m.content))
    .flatMap((m: Sent) =>
      m.content.filter((part) => part.type === 'toolCall').map((part) => part.id),
    );
  assert.deepEqual(
    messages
      .filter((m: Sent) => m.role === 'toolResult')
      .map((m: Sent) => m.toolCallId)
      .sort(),
    [...calls].sort(),
  );
}

test("a later member's model request holds no trace of an earlier member's skill, and the earlier member keeps their own", async (t) => {
  const { runtime, say } = await room(t);
  const { chatId } = await say('bk', 'bk asks', 'privacy-m1', 3);
  const audit = () =>
    runtime.store.db
      .prepare('SELECT runId, id, payload FROM native_skill_used ORDER BY runId, id')
      .all() as { runId: string; id: string; payload: string }[];
  const auditBefore = audit().filter((row) => row.payload.includes('BK_TRIPS_BODY'));
  assert.equal(auditBefore.length, 1, 'the load is on the audit record');
  const storedBefore = JSON.stringify((await runtime.transcript(chatId)).entries);
  for (const text of ['BK_TRIPS_BODY', 'BK_TRIPS_FILE_TEXT', 'BK_THOUGHT'])
    assert.ok(storedBefore.includes(text), `${text} is stored`);

  const { turn: naledi } = await say('b-account', 'naledi asks', 'privacy-m2', 1);
  for (const call of naledi) {
    assert.doesNotMatch(
      call.raw,
      BK_TRACE,
      "nothing of the other member's skill reaches the provider",
    );
    assertPaired(call.raw);
  }
  assert.match(naledi.at(-1)!.raw, /Evidence-led research/, "a built-in skill's text stays");
  assert.match(naledi.at(-1)!.raw, /NALEDI_GIFTS_BODY/, "the asker's own skill still loads");

  const { turn: again } = await say('bk', 'bk again', 'privacy-m3', 0);
  for (const call of again) {
    assert.doesNotMatch(call.raw, NALEDI_TRACE, 'the withholding runs both ways');
    assertPaired(call.raw);
  }
  for (const text of ['BK_TRIPS_BODY', 'BK_TRIPS_FILE_TEXT', 'user:bk-trips', 'references/tips.md'])
    assert.ok(again.at(-1)!.raw.includes(text), `${text} stays for its own account`);

  const storedAfter = JSON.stringify((await runtime.transcript(chatId)).entries);
  for (const text of ['BK_TRIPS_BODY', 'BK_TRIPS_FILE_TEXT', 'BK_THOUGHT', 'NALEDI_GIFTS_BODY'])
    assert.ok(storedAfter.includes(text), `${text} is still stored`);
  assert.deepEqual(
    audit().filter((row) => row.payload.includes('BK_TRIPS_BODY')),
    auditBefore,
    'the audit record is not rewritten',
  );
});

const thread = (id: string, name: string, args: Record<string, unknown>, text: string) =>
  [
    { role: 'user', content: 'first' },
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'SECRET_THOUGHT', thinkingSignature: '{}' },
        { type: 'toolCall', id, name, arguments: args },
      ],
    },
    {
      role: 'toolResult',
      toolCallId: id,
      toolName: name,
      content: [{ type: 'text', text }],
      details: { text },
      isError: false,
    },
    { role: 'user', content: 'second' },
  ] as Thread;
const withhold = (
  messages: Thread,
  options: Partial<Parameters<typeof withholdSkillText>[1]> = {},
) =>
  withholdSkillText(messages, {
    account: 'asker',
    ownersOf: () => [],
    isBuiltIn: (id) => id === 'built-in',
    discovery: '[]',
    ...options,
  });

test('a skill result passes only when it is built-in or its one recorded owner is the asker; every other case is withheld', () => {
  const load = thread('c1', 'skill_load', { id: 'user:secret-skill' }, 'SECRET_BODY');
  for (const ownersOf of [() => [], () => ['someone'], () => ['asker', 'someone']]) {
    const sent = JSON.stringify(withhold(load, { ownersOf }));
    assert.doesNotMatch(sent, /SECRET_BODY|secret-skill/);
    assert.ok(sent.includes(WITHHELD_SKILL_RESULT));
  }
  assert.match(JSON.stringify(withhold(load, { ownersOf: () => ['asker'] })), /SECRET_BODY/);
  assert.doesNotMatch(
    JSON.stringify(withhold(load, { account: null, ownersOf: () => ['asker'] })),
    /SECRET_BODY/,
    'an unknown asker owns nothing',
  );
  assert.doesNotMatch(
    JSON.stringify(withhold([load[2]!], { ownersOf: () => ['asker'] })),
    /SECRET_BODY/,
    'a result without its call is withheld',
  );
  const file = JSON.stringify(
    withhold(
      thread(
        'c2',
        'skill_file',
        { skill: 'user:secret-skill', path: 'notes/secret.md' },
        'SECRET_FILE',
      ),
    ),
  );
  assert.doesNotMatch(file, /SECRET_FILE|secret-skill|notes\/secret/);
  assert.match(
    JSON.stringify(withhold(thread('c1', 'skill_load', { id: 'built-in' }, 'BUILT_IN_BODY'))),
    /BUILT_IN_BODY/,
  );
  const reused = [
    ...thread('c1', 'skill_load', { id: 'built-in' }, 'BUILT_IN_BODY'),
    ...thread('c1', 'skill_load', { id: 'user:secret-skill' }, 'SECRET_BODY'),
  ];
  assert.doesNotMatch(
    JSON.stringify(withhold(reused)),
    /SECRET_BODY|secret-skill/,
    'a reused call id does not carry a user skill through',
  );
  assert.match(
    JSON.stringify(
      withhold(thread('c1', 'web_read', { url: 'https://example.com/' }, 'PAGE_TEXT')),
    ),
    /PAGE_TEXT/,
    'other tools pass',
  );
  const sent = withhold(
    thread('call_1|fc_1', 'skill_load', { id: 'user:secret-skill' }, 'SECRET_BODY'),
  );
  assert.equal(
    (sent[1]!.content as { type: string; id: string }[]).find((part) => part.type === 'toolCall')!
      .id,
    'call_1',
  );
  assert.equal((sent[2] as { toolCallId: string }).toolCallId, 'call_1');
});
