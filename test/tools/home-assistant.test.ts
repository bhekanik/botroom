import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { CLEAN_LABEL, capabilityMatches } from '../../server/trust/trust.ts';
import { toolCrossing } from '../../server/policy/tool-sinks.ts';
import { Policy } from '../../server/policy/policy.ts';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Privacy } from '../../server/access/index.ts';
import { ProviderKeys } from '../../server/vault/provider-keys.ts';
import { HomeAssistant, checkArgs } from '../../server/tools/home-assistant.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { Capability } from '../../server/trust/trust.ts';

import type { Runtime } from '../../server/runtime/compose.ts';

type Labels = NonNullable<NonNullable<Parameters<Policy['decideToolCall']>[0]['trust']>['labels']>;
type HomeArgs = Parameters<HomeAssistant['run']>[0];
type HomeResult = { status: string; reason?: string };
type Decision = { decision: string; cardId: string; capabilityId?: string | null };
type Plan = [name: string, args: JsonObject][];
type DecideArgs = Parameters<Policy['decideToolCall']>[0]['args'];

const HOST = 'home.example.com';
const ORIGIN = `https://${HOST}`;
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.home-assistant-test-token.0123456789abcdef';
const SECRET = 'test-secret-that-is-long-enough-1234';
const CLEAN = { ...CLEAN_LABEL, sources: [] };
const HOME: Labels = {
  integrity: 'untrusted',
  confidentiality: 'private',
  sources: [{ kind: 'home', id: 'h1', name: 'Home', at: 1 }],
};

function fakeHome() {
  const calls: {
    url: string;
    path: string;
    method: string;
    body: { entity_id?: string } | null;
    redirect: RequestRedirect | undefined;
  }[] = [];
  const states = [
    {
      entity_id: 'light.peg_board',
      state: 'off',
      attributes: { friendly_name: 'Peg board', brightness: null, note: `echo ${TOKEN}` },
      last_changed: '2026-11-11T08:00:00Z',
    },
    { entity_id: 'light.kitchen', state: 'on', attributes: { friendly_name: 'Kitchen' } },
    { entity_id: 'lock.front_door', state: 'locked', attributes: { friendly_name: 'Front door' } },
    { entity_id: 'switch.kettle', state: 'off', attributes: { friendly_name: 'Kettle' } },
  ];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (
    url: string | URL | Request,
    init: RequestInit & { headers?: Record<string, string>; body?: string } = {},
  ) => {
    const { pathname } = new URL(url as string);
    calls.push({
      url: String(url),
      path: pathname,
      method: init.method ?? 'GET',
      body: init.body ? JSON.parse(init.body) : null,
      redirect: init.redirect,
    });
    if (init.headers?.authorization !== `Bearer ${TOKEN}`)
      return json({ message: '401: Unauthorized' }, 401);
    if (pathname === '/api/') return json({ message: 'API running.' });
    if (pathname === '/api/states') return json(states);
    if (pathname.startsWith('/api/states/')) {
      const one = states.find((state) => state.entity_id === pathname.slice('/api/states/'.length));
      return one ? json(one) : json({ message: 'Entity not found.' }, 404);
    }
    const service = /^\/api\/services\/([a-z_]+)\/([a-z0-9_]+)$/.exec(pathname);
    if (service && init.method === 'POST')
      return json(states.filter((state) => state.entity_id === JSON.parse(init.body!).entity_id));
    return json({ message: 'Not found' }, 404);
  };
  return { calls, fetch: fetch as typeof globalThis.fetch };
}

function homeStore(t: TestContext, fetch = fakeHome().fetch) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const keys = new ProviderKeys(store.db, SECRET);
  return { store, keys, home: new HomeAssistant({ db: store.db, keys, fetch }) };
}

test('arguments are bounded: names match the pattern, a call names one entity in its own domain, data is small and carries no second target', () => {
  assert.equal(
    (
      checkArgs({
        action: 'call',
        domain: 'light',
        service: 'turn_on',
        entity_id: 'light.peg_board',
        data: { brightness_pct: 40 },
      }) as { path: string }
    ).path,
    '/api/services/light/turn_on',
  );
  for (const [label, args] of [
    ['a path in the entity', { action: 'state', entity_id: '../config' }],
    [
      'a slash in the service',
      { action: 'call', domain: 'light', service: 'turn_on/../../config' },
    ],
    [
      'an entity in another domain',
      { action: 'call', domain: 'light', service: 'turn_on', entity_id: 'lock.front_door' },
    ],
    [
      'a second target in data',
      {
        action: 'call',
        domain: 'light',
        service: 'turn_on',
        entity_id: 'light.peg_board',
        data: { entity_id: 'lock.front_door' },
      },
    ],
    [
      'an area in data',
      { action: 'call', domain: 'light', service: 'turn_on', data: { area_id: 'house' } },
    ],
  ] as [string, object][])
    assert.ok(checkArgs(args).problem, label);
});

test('the token is checked against /api/ before it is saved', async (t) => {
  const stub = fakeHome();
  const { home } = homeStore(t, stub.fetch);
  for (const url of [
    'http://home.example.com',
    'https://user:pw@home.example.com',
    'https://home.example.com/hass',
    'http://169.254.169.254:8123',
    'http://192.168.1.1:8123',
  ])
    await assert.rejects(home.connect('owner', { url, token: TOKEN }), /https address/);
  assert.equal(stub.calls.length, 0, 'an invalid address never receives the token');
  await assert.rejects(
    home.connect('owner', { url: ORIGIN, token: 'wrong-token-but-long-enough-1234' }),
    /didn’t accept that token/,
  );
  assert.equal(home.view('owner').connected, false, 'a refused token saves nothing');
  const other = homeStore(t, async () => new Response('<html>hello</html>', { status: 200 })).home;
  await assert.rejects(
    other.connect('owner', { url: ORIGIN, token: TOKEN }),
    /didn’t answer like Home Assistant/,
  );
  const saved = await home.connect('owner', { url: `${ORIGIN}/`, token: TOKEN });
  assert.deepEqual([saved.url, saved.host], [ORIGIN, HOST]);

  const lanSaved = await home.connect('owner', { url: 'http://192.168.1.50:8123/', token: TOKEN });
  assert.deepEqual(
    [lanSaved.url, lanSaved.host],
    ['http://192.168.1.50:8123', '192.168.1.50:8123'],
  );

  const localSaved = await home.connect('owner', {
    url: 'http://homeassistant.local:8123',
    token: TOKEN,
  });
  assert.deepEqual(
    [localSaved.url, localSaved.host],
    ['http://homeassistant.local:8123', 'homeassistant.local:8123'],
  );

  const customPortHttps = await home.connect('owner', {
    url: 'https://home.example.com:8123',
    token: TOKEN,
  });
  assert.deepEqual(
    [customPortHttps.url, customPortHttps.host],
    ['https://home.example.com:8123', 'home.example.com:8123'],
  );
});

test('a request goes only to the host the person decided on, and never follows a redirect', async (t) => {
  const stub = fakeHome();
  const { home } = homeStore(t, stub.fetch);
  await home.connect('owner', { url: ORIGIN, token: TOKEN });
  const before = stub.calls.length;
  assert.equal(
    (
      (await home.run(
        { action: 'states' },
        { account: 'owner', decidedHost: 'elsewhere.example.com' },
      )) as HomeResult
    ).reason,
    'changed',
  );
  assert.equal(stub.calls.length, before);
  const call = await home.run(
    {
      action: 'call',
      domain: 'light',
      service: 'turn_on',
      entity_id: 'light.peg_board',
      data: { brightness_pct: 40 },
    } as HomeArgs,
    { account: 'owner', decidedHost: HOST },
  );
  assert.equal(call.status, 'ok');
  assert.deepEqual(
    [stub.calls.at(-1)!.url, stub.calls.at(-1)!.redirect],
    [`${ORIGIN}/api/services/light/turn_on`, 'manual'],
  );
});

test('no host or refused arguments mean nothing can leave, and a lock, an alarm, a garage door, a script or an unnamed domain can never be granted', () => {
  assert.equal(
    toolCrossing('home_assistant', { action: 'states' }),
    null,
    'no Home Assistant set up',
  );
  assert.equal(
    toolCrossing('home_assistant', { action: 'state', entity_id: '../x' }, { homeHost: HOST }),
    null,
    'refused arguments send nothing',
  );
  for (const domain of ['lock', 'alarm_control_panel', 'cover', 'script'])
    assert.equal(
      toolCrossing(
        'home_assistant',
        { action: 'call', domain, service: 'turn_on' },
        { homeHost: HOST },
      )!.grantable,
      false,
      domain,
    );
  assert.equal(
    toolCrossing(
      'home_assistant',
      { action: 'call', domain: 'homeassistant', service: 'restart' },
      { homeHost: HOST },
    )!.grantable,
    false,
  );
});

test('a send grant for /api/services/light/ matches a light call and never a lock call', () => {
  const now = Date.now();
  const grant: Capability = {
    id: 'cap',
    account: 'owner',
    botId: 'bot',
    sink: 'net.send',
    dataClass: 'private',
    expiresAt: now + 86_400_000,
    scope: { hosts: [HOST], methods: ['POST'], pathPrefix: '/api/services/light/' },
  };
  const call = (path: string) => ({
    sink: 'net.send',
    account: 'owner',
    botId: 'bot',
    hosts: [HOST],
    methods: ['POST'],
    path,
    now,
  });
  assert.equal(capabilityMatches(grant, call('/api/services/light/turn_on'), HOME), true);
  assert.equal(capabilityMatches(grant, call('/api/services/lock/unlock'), HOME), false);
  assert.equal(capabilityMatches(grant, call('/api/services/light/../lock/unlock'), HOME), false);
});

function policyHarness(t: TestContext) {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  const policy = new Policy(store);
  const bot = store.createBot({
    name: 'Grace',
    instructions: 'Home',
    provider: 'fake',
    model: 'fake',
  });
  store.addChat('chat', bot.id, 'Lights');
  const privacy = new Privacy(store);
  privacy.recordBot(bot.id, 'owner');
  privacy.recordChat('chat', 'owner');
  policy.owns = (account, botId) => privacy.ownsBot(account, botId!);
  policy.homeHost = (account) => (account === 'owner' ? HOST : null);
  t.after(() => {
    execution.close();
    store.close();
  });
  let calls = 0;
  const decide = (args: DecideArgs, labels: Labels = CLEAN) =>
    policy.decideToolCall({
      name: 'home_assistant',
      args,
      chatId: 'chat',
      botId: bot.id,
      account: 'owner',
      principals: [bot.id],
      rootRunId: `root-${++calls}`,
      trust: { labels, untrusted: false, unattended: false },
      requestKey: `tool-${calls}`,
      deadline: Date.now() + 60_000,
    }) as Decision;
  const answer = (card: { id: string; fingerprint: string }, extra = {}) =>
    policy.decideCard(
      { id: card.id, fingerprint: card.fingerprint, decision: 'allow', ...extra },
      'owner',
    );
  return { store, policy, bot, decide, answer };
}
const light = (entity = 'light.peg_board', service = 'turn_on') => ({
  action: 'call',
  domain: 'light',
  service,
  entity_id: entity,
});
const lock = { action: 'call', domain: 'lock', service: 'unlock', entity_id: 'lock.front_door' };

test('a lock call always asks and offers no grant, even with a grant that covers the whole host', (t) => {
  const h = policyHarness(t);
  const first = h.decide(lock as DecideArgs);
  assert.equal(first.decision, 'ask');
  const card = h.policy.card(first.cardId)!;
  assert.equal(card.payload.capabilityOffer, undefined);
  assert.throws(() => h.answer(card, { grant: true, expiry: '30d' }), /no capability offer/);
  h.policy.grantCapability({
    account: 'owner',
    botId: h.bot.id,
    sink: 'net.send',
    dataClass: 'private',
    scope: { hosts: [HOST], methods: ['POST'] },
    expiresAt: Date.now() + 86_400_000,
    createdBy: 'owner',
  });
  assert.equal(h.decide(lock as DecideArgs).decision, 'ask');
});

test('Home Assistant reads pass at step 5 in marked runs, while secret runs and service calls still ask (D-912)', (t) => {
  const h = policyHarness(t);
  assert.equal(
    h.decide({ action: 'states', domain: 'light' } as DecideArgs, HOME).decision,
    'allow',
  );
  assert.equal(
    h.decide({ action: 'state', entity_id: 'light.peg_board' } as DecideArgs, HOME).decision,
    'allow',
  );
  const unattended = h.policy.decideToolCall({
    name: 'home_assistant',
    args: { action: 'states', domain: 'light' } as DecideArgs,
    chatId: 'chat',
    botId: h.bot.id,
    account: 'owner',
    principals: [h.bot.id],
    rootRunId: 'root-unattended',
    trust: { labels: HOME, untrusted: false, unattended: true, scheduled: true },
    requestKey: 'tool-unattended',
    deadline: Date.now() + 60_000,
  }) as Decision;
  assert.equal(unattended.decision, 'allow');
  const secretLabel: Labels = {
    integrity: 'untrusted',
    confidentiality: 'secret',
    sources: [{ kind: 'vault', id: 'v1', name: 'Vault', at: 1 }],
  };
  assert.equal(
    h.decide({ action: 'states', domain: 'light' } as DecideArgs, secretLabel).decision,
    'ask',
  );
  assert.equal(h.decide(light() as DecideArgs, HOME).decision, 'ask');
});

function models(plans: Map<string, Plan>) {
  const m = createModels() as ReturnType<typeof createModels> & { results: string[] };
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const results = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    const next = ([...plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [])[
      results.length
    ];
    if (results.length) m.results.push(JSON.stringify(results.at(-1)!.content));
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: next
        ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
        : [{ type: 'text', text: 'Done.' }],
      stopReason: next ? 'toolUse' : 'stop',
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
  m.results = [];
  return m;
}

test('through the runtime: read the lights, ask to turn one on, grant lights, then the next light runs and a lock still asks; the token is nowhere', async (t) => {
  const plans = new Map<string, Plan>();
  const scripted = models(plans);
  const stub = fakeHome();
  const dir = await mkdtemp(join(tmpdir(), 'botroom-home-'));
  const runtime = await createRuntime(dir, {
    models: scripted,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: SECRET,
    homeAssistant: { fetch: stub.fetch },
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'Grace' });
  const send = async (text: string) => {
    const chat = await runtime.createChat(bot.id);
    scripted.results.length = 0;
    await (
      await runtime.submit(chat.id, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    return chat.id;
  };
  const tool = (args: JsonObject): Plan[number] => ['home_assistant', args];

  plans.set('lights please', [tool({ action: 'states', domain: 'light' })]);
  await send('lights please');
  assert.match(scripted.results[0]!, /setup_needed/);
  assert.equal(stub.calls.length, 0, 'nothing is sent before it is set up');

  await runtime.homeAssistant.connect('owner', { url: ORIGIN, token: TOKEN });
  plans.set('turn on the peg board', [tool({ action: 'states', domain: 'light' }), tool(light())]);
  const chatId = await send('turn on the peg board');
  assert.match(scripted.results[0]!, /light\.peg_board \| off \| Peg board/);
  assert.match(scripted.results[1]!, /needs_owner_approval/);
  const [card] = runtime.policy.cards(chatId).filter((row) => row.status === 'pending');
  assert.equal(card!.payload.review!.title, 'Turn on Peg board light');
  assert.deepEqual(card!.payload.capabilityOffer!.scope, {
    hosts: [HOST],
    methods: ['POST'],
    pathPrefix: '/api/services/light/',
  });
  assert.equal(
    stub.calls.filter((call) => call.method === 'POST').length,
    0,
    'nothing changed before the person answered',
  );
  runtime.policy.decideCard(
    { id: card!.id, fingerprint: card!.fingerprint, decision: 'allow', grant: true, expiry: '30d' },
    'owner',
  );

  const peg = tool({ action: 'state', entity_id: 'light.peg_board' });
  plans.set('kitchen light off', [peg, tool(light('light.kitchen', 'turn_off'))]);
  const second = await send('kitchen light off');
  assert.match(scripted.results[0]!, /echo \[redacted\]/);
  assert.match(scripted.results[1]!, /status\W+ok/);
  assert.equal(runtime.policy.cards(second).length, 0, 'the light grant stopped the ask');
  assert.equal(stub.calls.at(-1)!.path, '/api/services/light/turn_off');

  const switchArgs = { domain: 'switch', service: 'turn_on', entity_id: 'switch.kettle' };
  plans.set('turn on the kettle', [tool({ action: 'call', ...switchArgs })]);
  const switchChat = await send('turn on the kettle');
  assert.match(scripted.results[0]!, /needs_owner_approval/);
  const switchCards = runtime.policy.cards(switchChat);
  assert.equal(switchCards.filter((row) => row.status === 'pending').length, 1);
  assert.ok(!stub.calls.some((call) => call.path.startsWith('/api/services/switch/')));

  plans.set('unlock the door', [tool(lock)]);
  const third = await send('unlock the door');
  assert.match(scripted.results[0]!, /needs_owner_approval/);
  const [lockCard] = runtime.policy.cards(third);
  assert.equal(lockCard!.payload.capabilityOffer, undefined, 'a lock offers no grant');
  assert.equal(
    stub.calls.some((call) => call.path.startsWith('/api/services/lock/')),
    false,
  );

  const everything = JSON.stringify([
    scripted.results,
    runtime.policy.cards(chatId),
    runtime.policy.cards(second),
    runtime.policy.cards(third),
    runtime.homeAssistant.view('owner'),
  ]);
  assert.equal(everything.includes(TOKEN), false, 'the token is in no result and no card');
  for (const { name } of runtime.store.db
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all() as { name: string }[]) {
    assert.equal(
      JSON.stringify(runtime.store.db.prepare(`SELECT * FROM "${name}"`).all()).includes(TOKEN),
      false,
      name,
    );
  }
});
