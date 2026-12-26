import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { OverallLimitError } from '../../server/spend/cost-budgets.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage, JsonObject, Message } from '@earendil-works/pi-ai';
import type { MutableModels } from '@earendil-works/pi-ai/models';
import type { LeaseGrant } from '../../server/computers/index.ts';
import type { PiEntryData } from '../../server/conversation/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';

type Turn = { n: number; users: string[]; input: string | undefined; last: Message | undefined };
type Step = { tool?: [string, JsonObject]; text?: string; error?: string } | null | undefined;
type Plan = (turn: Turn) => Step;
type Runtime = Awaited<ReturnType<typeof boot>>['runtime'];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => unknown, label: string) {
  for (let i = 0; i < 400; i++) {
    if (await check()) return;
    await wait(50);
  }
  assert.fail(`Timed out waiting for ${label}`);
}
const textOf = (
  message: { content?: string | { type: string; text?: string }[] | null } | undefined,
) =>
  typeof message?.content === 'string'
    ? message.content
    : (message?.content ?? [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');

function scripted(plan: Plan, gate?: (turn: Turn) => Promise<void>) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const usage = {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    const base = {
      role: 'assistant' as const,
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
      usage,
    };
    const stream = createAssistantMessageEventStream();
    let turn: Turn | undefined;
    let message: AssistantMessage & { stopReason: 'toolUse' | 'stop' | 'error' };
    if (context.systemPrompt)
      message = {
        ...base,
        content: [{ type: 'text', text: '{"title":"A chat"}' }],
        stopReason: 'stop',
      };
    else {
      const users = context.messages.filter((x) => x.role === 'user').map(textOf);
      turn = {
        n: context.messages.filter((x) => x.role === 'toolResult' && !x.isError).length,
        users,
        input: users.at(-1),
        last: context.messages.at(-1),
      };
      const step = plan(turn) ?? { text: 'Done.' };
      message = step.error
        ? { ...base, content: [], stopReason: 'error', errorMessage: step.error }
        : {
            ...base,
            content: step.tool
              ? [
                  {
                    type: 'toolCall',
                    id: randomUUID(),
                    name: step.tool[0],
                    arguments: step.tool[1],
                  },
                ]
              : [{ type: 'text', text: step.text! }],
            stopReason: step.tool ? 'toolUse' : 'stop',
          };
    }
    queueMicrotask(async () => {
      if (turn) await gate?.(turn);
      stream.push({ type: 'start', partial: message });
      if (message.stopReason === 'error')
        stream.push({ type: 'error', reason: 'error', error: message });
      else stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}
const refused = (last: Message | undefined) => last?.role === 'toolResult' && last.isError;
const longWork =
  (needs: number, extra: Plan = () => null): Plan =>
  (ctxt) =>
    extra(ctxt) ??
    (refused(ctxt.last)
      ? { text: 'Note: carrying on.' }
      : ctxt.n >= needs
        ? { text: 'All done.' }
        : { tool: ['calculate', { expression: `${ctxt.n}+1` }] });

async function boot(
  t: TestContext,
  models: MutableModels,
  options: RuntimeOptions = {},
  directory: string | null = null,
) {
  const dir = directory ?? (await mkdtemp(join(tmpdir(), 'botroom-slices2-')));
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: 'test-secret-that-is-long-enough-1234',
    ...options,
  });
  let closed = false;
  const close = async () => {
    if (!closed) {
      closed = true;
      await runtime.close();
    }
  };
  t.after(async () => {
    await close();
    if (!directory) await rm(dir, { recursive: true, force: true });
  });
  return { runtime, dir, close };
}
const ask = (runtime: Runtime, chat: { id: string }, text: string) =>
  runtime.submit(chat.id, text, randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
const slicesOf = (runtime: Runtime, chat: { id: string }) =>
  runtime.store.slicesOf(runtime.store.latestRun(chat.id)!.rootRunId);
const settled = (runtime: Runtime, chat: { id: string }, count: number) =>
  until(
    () =>
      slicesOf(runtime, chat).length === count &&
      runtime.store.latestRun(chat.id)!.status === 'completed' &&
      !runtime.store.run(chat.id),
    `${count} slices`,
  );

test('a later slice starts from the work item the request is on: its next action and evidence', async (t) => {
  const { runtime } = await boot(
    t,
    scripted(
      longWork(60, ({ n, last }) =>
        n === 0 && !refused(last)
          ? {
              tool: [
                'work_open',
                {
                  title: 'Rank the listings',
                  doneWhen: 'A ranked sheet exists',
                  nextAction: 'Open listing 21',
                },
              ],
            }
          : null,
      ),
    ),
  );
  const bot = runtime.createBot({ name: 'Slicer' }),
    chat = await runtime.createChat(bot.id);
  await (await ask(runtime, chat, 'work through all the listings')).wait(ctx);
  await settled(runtime, chat, 2);
  const entries = (await runtime.monitor(chat.id)).entries;
  const sliceInput = entries.find(
    (entry) => entry.kind === 'botroom.input' && entry.data?.continues,
  )!;
  assert.match(
    textOf(sliceInput.model!.find((message) => message.role === 'user')),
    /“Rank the listings” \(open\); next action: Open listing 21; evidence so far: none/,
  );
  assert.equal(sliceInput.data!.slice, 2);
  assert.equal(typeof (sliceInput.data as PiEntryData & { after?: string }).after, 'string');
});

test("every slice of the request has the person's own message behind it: a tool that needs it works in slice 2", async (t) => {
  let asked = false;
  const { runtime } = await boot(
    t,
    scripted(
      longWork(60, ({ n, users, last }) => {
        if (users.length < 2 || n < 50 || asked || refused(last)) return null;
        asked = true;
        return {
          tool: [
            'remember_about_you',
            { text: 'Is vegetarian', category: 'food', quote: 'I am vegetarian' },
          ],
        };
      }),
    ),
  );
  const bot = runtime.createBot({ name: 'Slicer' }),
    chat = await runtime.createChat(bot.id);
  await (await ask(runtime, chat, 'I am vegetarian. Now work through all of it.')).wait(ctx);
  await settled(runtime, chat, 2);
  const first = (await runtime.monitor(chat.id)).entries.find(
    (entry) => entry.kind === 'botroom.input',
  )!;
  assert.deepEqual(
    runtime.store.db
      .prepare('SELECT account, text, quote, chatId, entryId FROM about_you')
      .all()
      .map((row) => ({ ...row })),
    [
      {
        account: 'owner',
        text: 'Is vegetarian',
        quote: 'I am vegetarian',
        chatId: chat.id,
        entryId: String(first.id),
      },
    ],
    "About you was saved from slice 2, quoted from the person's message and not from the slice prompt",
  );
  assert.equal(runtime.store.sliceNumber(runtime.store.latestRun(chat.id)!.id), 2);
});

test('a missing outcome recovers the original published page without a second owner prompt or publication', async (t) => {
  let link = '';
  const pushes: { kind: string }[] = [];
  let reached!: () => void, release!: () => void;
  const admitted = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  const { runtime } = await boot(
    t,
    scripted(({ n, users, last }) => {
      if (n === 0)
        return { tool: ['publish_page', { title: 'Answer', markdown: '# Answer\n\n42' }] };
      if (users.length === 1) return { text: 'Page made.' };
      return last?.role === 'toolResult' && last.toolName === 'run_outcome'
        ? { text: 'Here is the checked page.' }
        : { tool: ['run_outcome', { outcome: 'done', reason: 'The page exists', evidence: link }] };
    }),
    {
      pages: { appOrigin: 'https://botroom.example' },
      push: fake<NonNullable<RuntimeOptions['push']>>({
        sessionActive: () => true,
        send: async (_subscription, payload) => {
          pushes.push(JSON.parse(payload));
          return { statusCode: 201 };
        },
      }),
      beforeAdmission: async ({ source }) => {
        if (source === 'internal') {
          link = runtime.pages.list('owner')[0]!.link;
          reached();
          await hold;
        }
      },
    },
  );
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  runtime.push.subscribe('owner', 'session', {
    endpoint: 'https://fcm.googleapis.com/send/recovery',
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  });
  const bot = runtime.createBot({ name: 'Finisher' }),
    chat = await runtime.desks.ensure(bot.id, 'owner');
  await (await ask(runtime, chat, 'Put the answer 42 in a page.')).wait(ctx);
  await admitted;
  assert.equal(pushes.length, 0, 'an owed recovery is not completion');
  const root = runtime.store.latestRun(chat.id)!.rootRunId;
  runtime.store.markLabels(root, { integrity: 'untrusted', confidentiality: 'private' });
  release();
  await until(
    () => runtime.workItems.outcomeFor(runtime.store.latestRun(chat.id)!.id)?.outcome === 'done',
    'checked recovery outcome',
  );
  await until(() => pushes.length > 0, 'checked result notification');
  assert.deepEqual(
    pushes.map((push) => push.kind),
    ['result'],
  );
  const slices = slicesOf(runtime, chat);
  assert.equal(slices.length, 2);
  assert.equal(slices[1]!.rootRunId, slices[0]!.id);
  assert.equal(runtime.pages.list('owner').length, 1);
  assert.equal(runtime.pages.versions(runtime.pages.list('owner')[0]!.id).length, 1);
  const inputs = (await runtime.monitor(chat.id)).entries.filter(
    (entry) => entry.kind === 'botroom.input',
  );
  assert.equal(inputs.filter((entry) => !entry.data?.coordinator).length, 1);
  assert.equal(inputs[1]!.data?.coordinator, true);
  assert.equal(runtime.store.readLabels(root)?.integrity, 'untrusted');
  assert.equal(
    runtime.store.db.prepare('SELECT account FROM run_requesters WHERE rootRunId=?').get(root)!
      .account,
    'owner',
  );
});

test('missing-outcome recovery survives restart and uses the original page receipt exactly once', async (t) => {
  for (const boundary of ['after-settlement', 'before-settlement', 'before-settlement-revoked'])
    await t.test(boundary, async (t) => {
      let closing: Promise<void> | null = null;
      let root = '',
        page = { id: '', link: '' };
      const first = await boot(
        t,
        scripted(({ n }) =>
          n === 0
            ? { tool: ['publish_page', { title: 'Answer', markdown: '# Answer\n\n42' }] }
            : { text: 'Page made.' },
        ),
        {
          pages: { appOrigin: 'https://botroom.example' },
          beforeAdmission: async ({ source }) => {
            if (source === 'internal') {
              root = first.runtime.store.latestRun(chat.id)!.rootRunId;
              page = first.runtime.pages.list('owner')[0]!;
              if (boundary.startsWith('before-settlement')) {
                first.runtime.store.db
                  .prepare("UPDATE runs SET status='running' WHERE id=?")
                  .run(root);
                first.runtime.store.db
                  .prepare("UPDATE run_follow_through SET status='observing' WHERE sourceRunId=?")
                  .run(root);
              }
              if (boundary.endsWith('-revoked')) {
                first.runtime.privacy.share({
                  subject: 'bot',
                  id: bot.id,
                  person: 'account:partner',
                  shared: true,
                  actor: 'owner',
                  actionId: randomUUID(),
                });
                first.runtime.privacy.share({
                  subject: 'bot',
                  id: bot.id,
                  person: 'account:partner',
                  shared: false,
                  actor: 'owner',
                  actionId: randomUUID(),
                });
              }
              closing ??= first.close();
              throw new Error('Coordinator closing.');
            }
          },
        },
      );
      const bot = first.runtime.createBot({ name: 'Finisher' }),
        chat = await first.runtime.desks.ensure(bot.id, 'owner');
      await (await ask(first.runtime, chat, 'Put the answer 42 in a page.')).wait(ctx);
      await until(() => closing !== null, 'interrupted recovery admission');
      await closing;
      let calls = 0;
      const second = await boot(
        t,
        scripted(({ last }) => {
          calls++;
          return last?.role === 'toolResult' && last.toolName === 'run_outcome'
            ? { text: 'Here is the checked page.' }
            : {
                tool: [
                  'run_outcome',
                  { outcome: 'done', reason: 'The original page exists', evidence: page.link },
                ],
              };
        }),
        { pages: { appOrigin: 'https://botroom.example' } },
        first.dir,
      );
      if (boundary.endsWith('-revoked')) {
        await wait(1200);
        assert.equal(calls, 0);
        assert.equal(second.runtime.store.latestRun(chat.id)!.status, 'cancelled');
        assert.equal(second.runtime.store.slicesOf(root).length, 1);
        assert.equal(
          second.runtime.store.db
            .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=? AND kind='outcome'")
            .get(chat.id)!.n,
          0,
        );
        return;
      }
      await until(
        () =>
          second.runtime.workItems.outcomeFor(second.runtime.store.latestRun(chat.id)!.id)
            ?.outcome === 'done',
        'recovered checked outcome',
      );
      await wait(1200);
      assert.equal(second.runtime.store.slicesOf(root).length, 2);
      assert.equal(second.runtime.pages.versions(page.id).length, 1);
      assert.equal(second.runtime.pages.list('owner').length, 1);
      assert.deepEqual(
        second.runtime.store.db
          .prepare(
            "SELECT m.reason,f.status FROM run_follow_through f JOIN run_follow_through_meta m ON m.sourceRunId=f.sourceRunId WHERE f.rootRunId=? AND f.status NOT IN ('observing','settled')",
          )
          .all(root)
          .map((row) => ({ ...row })),
        [{ reason: 'missing_outcome', status: 'started' }],
      );
      await second.close();
      let repeated = 0;
      const third = await boot(
        t,
        scripted(() => {
          repeated++;
          return { text: 'This must not run.' };
        }),
        {},
        first.dir,
      );
      await wait(1200);
      assert.equal(repeated, 0, 'a second restart cannot repeat delivered recovery');
      assert.equal(third.runtime.store.slicesOf(root).length, 2);
      assert.equal(third.runtime.pages.versions(page.id).length, 1);
    });
});

test('a repair that still omits the outcome fails truthfully once instead of looping or completing', async (t) => {
  const { runtime, dir, close } = await boot(
    t,
    scripted(() => ({ text: 'I will check the options.' })),
  );
  const bot = runtime.createBot({ name: 'Finisher' }),
    chat = await runtime.desks.ensure(bot.id, 'owner');
  await (await ask(runtime, chat, 'Choose the best option.')).wait(ctx);
  await until(
    () => runtime.store.latestRun(chat.id)?.status === 'failed',
    'truthful recovery failure',
  );
  await wait(1200);
  assert.equal(slicesOf(runtime, chat).length, 2);
  const notices = runtime.store.db
    .prepare("SELECT payloadJson FROM journal_entries WHERE chatId=? AND kind='outcome'")
    .all(chat.id);
  assert.equal(notices.length, 1);
  assert.match(
    JSON.parse(String(notices[0]!.payloadJson)).text,
    /couldn’t confirm that this is done/,
  );
  const shown = await runtime.snapshot(chat.id, 'owner');
  assert.equal(shown.stopNotice!.text, JSON.parse(String(notices[0]!.payloadJson)).text);
  assert.match(
    shown.bots.find((row) => row.id === bot.id)!.activity!.label,
    /not confirmed as done/,
  );
  assert.equal(runtime.workItems.outcomeFor(runtime.store.latestRun(chat.id)!.id), null);
  const repair = runtime.store.latestRun(chat.id)!;
  runtime.store.db.prepare("UPDATE runs SET status='running' WHERE id=?").run(repair.id);
  runtime.store.db
    .prepare("UPDATE run_follow_through SET status='observing' WHERE sourceRunId=?")
    .run(repair.id);
  runtime.store.db
    .prepare("DELETE FROM journal_entries WHERE chatId=? AND kind='outcome'")
    .run(chat.id);
  await close();
  let calls = 0;
  const rebooted = await boot(
    t,
    scripted(() => {
      calls++;
      return { text: 'This must not run.' };
    }),
    {},
    dir,
  );
  await wait(1200);
  assert.equal(calls, 0, 'restart after a second missing outcome cannot grant another repair');
  assert.equal(rebooted.runtime.store.latestRun(chat.id)!.status, 'failed');
  assert.equal(rebooted.runtime.store.slicesOf(repair.rootRunId).length, 2);
  assert.equal(
    rebooted.runtime.store.db
      .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=? AND kind='outcome'")
      .get(chat.id)!.n,
    1,
  );
});

test('a recognized choice can make 22 explicit progress continuations without spending its missing-outcome repair', async (t) => {
  const { runtime } = await boot(
    t,
    scripted(({ n, last }) =>
      last?.role === 'toolResult'
        ? { text: n <= 22 ? 'Another option checked.' : 'Choose option A.' }
        : n < 22
          ? {
              tool: [
                'run_outcome',
                {
                  outcome: 'continue',
                  reason: 'Checking the remaining options.',
                  nextAction: `Check option ${n + 1}.`,
                  evidence: `Checked ${n} options.`,
                },
              ],
            }
          : {
              tool: [
                'run_outcome',
                {
                  outcome: 'done',
                  reason: 'The comparison is complete.',
                  evidence: 'All options checked.',
                  pick: 'Option A',
                },
              ],
            },
    ),
  );
  const bot = runtime.createBot({ name: 'Finisher' }),
    chat = await runtime.desks.ensure(bot.id, 'owner');
  await (await ask(runtime, chat, 'Choose the best option.')).wait(ctx);
  await until(
    () => runtime.workItems.outcomeFor(runtime.store.latestRun(chat.id)!.id)?.outcome === 'done',
    'the checked choice after 22 continuations',
  );
  assert.equal(slicesOf(runtime, chat).length, 23);
  assert.equal(
    runtime.store.db
      .prepare(
        "SELECT COUNT(*) AS n FROM run_follow_through f JOIN run_follow_through_meta m ON m.sourceRunId=f.sourceRunId WHERE m.reason='missing_outcome' AND f.status NOT IN ('observing','settled')",
      )
      .get()!.n,
    0,
  );
});

test('ordinary replies and explicit waiting, asking and blocked outcomes do not enter missing-outcome recovery', async (t) => {
  for (const kind of ['ordinary', 'budget'])
    for (const mode of kind === 'ordinary'
      ? ['greeting', 'simple', 'wait', 'ask', 'blocked']
      : ['wait', 'ask', 'done', 'blocked'])
      await t.test(`${kind}/${mode}`, async (t) => {
        const outcomeArgs: JsonObject = { outcome: mode, reason: 'A real dependency remains.' };
        if (mode === 'done') {
          outcomeArgs.reason = 'The options were checked.';
          outcomeArgs.evidence = 'All options checked.';
          outcomeArgs.pick = 'Option A';
        } else outcomeArgs.waitingOn = 'The available options.';
        const { runtime } = await boot(
          t,
          scripted(({ n, last }) =>
            n === 0 && !['greeting', 'simple'].includes(mode)
              ? {
                  tool: ['run_outcome', outcomeArgs],
                }
              : kind === 'budget' && !refused(last)
                ? { tool: ['calculate', { expression: `${n}+1` }] }
                : { text: 'Here is the reply.' },
          ),
        );
        const bot = runtime.createBot({ name: 'Finisher' }),
          chat = await runtime.desks.ensure(bot.id, 'owner');
        await (
          await ask(
            runtime,
            chat,
            mode === 'greeting'
              ? 'Hello.'
              : mode === 'simple'
                ? 'What is 2 + 2?'
                : 'Choose the best option.',
          )
        ).wait(ctx);
        await until(() => !runtime.store.run(chat.id), 'settlement');
        assert.equal(slicesOf(runtime, chat).length, 1);
        assert.equal(
          runtime.store.db
            .prepare(
              "SELECT COUNT(*) AS n FROM run_follow_through WHERE status NOT IN ('observing','settled')",
            )
            .get()!.n,
          0,
        );
        if (!['greeting', 'simple'].includes(mode))
          assert.equal(
            runtime.workItems.outcomeFor(runtime.store.latestRun(chat.id)!.id)?.outcome,
            mode,
          );
      });
});

test('a side question runs before owed recovery and its read labels follow the original root', async (t) => {
  let runtime: Runtime,
    chatId = '';
  const seen: string[] = [];
  ({ runtime } = await boot(
    t,
    scripted(({ input, last }) => {
      if (input?.includes('side question')) {
        seen.push('side');
        runtime.store.markLabels(runtime.store.latestRun(chatId)!.rootRunId, {
          integrity: 'untrusted',
          confidentiality: 'private',
        });
        return { text: 'The side answer is 4.' };
      }
      if (!input?.includes('automatic continuation')) return { text: 'I am checking the options.' };
      seen.push('repair');
      return last?.role === 'toolResult'
        ? { text: 'Choose option A.' }
        : {
            tool: [
              'run_outcome',
              {
                outcome: 'done',
                reason: 'The comparison is complete.',
                evidence: 'The options were checked.',
                pick: 'Option A',
              },
            ],
          };
    }),
  ));
  const bot = runtime.createBot({ name: 'Finisher' }),
    chat = await runtime.desks.ensure(bot.id, 'owner');
  chatId = chat.id;
  const first = await ask(runtime, chat, 'Choose the best option.');
  await first.wait(ctx);
  const root = runtime.store.latestRun(chat.id)!.rootRunId;
  await (await ask(runtime, chat, 'A side question: what is 2 + 2?')).wait(ctx);
  await until(
    () =>
      runtime.store
        .slicesOf(root)
        .some((run) => runtime.workItems.outcomeFor(run.id)?.outcome === 'done'),
    'original choice recovery after the side question',
  );
  assert.equal(seen[0], 'side');
  assert.equal(runtime.store.readLabels(root)?.integrity, 'untrusted');
  assert.equal(runtime.store.slicesOf(root).length, 2);
  assert.notEqual(
    runtime.store.db
      .prepare('SELECT rootRunId FROM runs WHERE chatId=? AND rootRunId<>? LIMIT 1')
      .get(chat.id, root)?.rootRunId,
    undefined,
  );
});

test('Stop, cleared content and changed privacy or requester cancel a recovery already entering admission', async (t) => {
  for (const kind of ['missing-outcome', 'budget'])
    for (const mode of ['stop', 'clear', 'share-revoke', 'requester'])
      await t.test(`${kind}/${mode}`, async (t) => {
        let reached!: () => void,
          release!: () => void,
          calls = 0;
        const admitted = new Promise<void>((resolve) => {
          reached = resolve;
        });
        const hold = new Promise<void>((resolve) => {
          release = resolve;
        });
        t.after(() => release());
        const { runtime } = await boot(
          t,
          scripted((turn) => {
            calls++;
            if (kind === 'budget') return longWork(60)(turn);
            return { text: 'I will check the options.' };
          }),
          {
            beforeAdmission: async ({ source }) => {
              if (source === 'internal') {
                reached();
                await hold;
              }
            },
          },
        );
        const bot = runtime.createBot({ name: 'Finisher' }),
          chat = await runtime.desks.ensure(bot.id, 'owner');
        await (await ask(runtime, chat, 'Choose the best option.')).wait(ctx);
        await admitted;
        const before = calls,
          root = runtime.store.latestRun(chat.id)!.rootRunId;
        if (mode === 'stop') await runtime.stop(chat.id);
        if (mode === 'clear') {
          const clearing = runtime.clearConversation({
            botId: bot.id,
            operationId: randomUUID(),
            account: 'owner',
          });
          await until(
            () =>
              runtime.store.db
                .prepare('SELECT epoch FROM chat_stop_epochs WHERE chatId=?')
                .get(chat.id)?.epoch,
            'clear Stop fence',
          );
          release();
          await clearing;
        }
        if (mode === 'share-revoke') {
          runtime.privacy.share({
            subject: 'bot',
            id: bot.id,
            person: 'account:partner',
            shared: true,
            actor: 'owner',
            actionId: randomUUID(),
          });
          runtime.privacy.share({
            subject: 'bot',
            id: bot.id,
            person: 'account:partner',
            shared: false,
            actor: 'owner',
            actionId: randomUUID(),
          });
        }
        if (mode === 'requester')
          runtime.store.db
            .prepare('UPDATE run_requesters SET account=? WHERE rootRunId=?')
            .run('account:partner', root);
        release();
        await wait(300);
        assert.equal(calls, before, 'changed authority prevents another model call');
        const notices = runtime.store.db
          .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=? AND kind='outcome'")
          .get(chat.id)!.n;
        assert.equal(
          notices,
          kind === 'budget' && mode !== 'clear' ? 1 : 0,
          'only a generic blocked notice, never a stale private result',
        );
        if (kind === 'budget' && mode !== 'clear') {
          assert.equal(runtime.store.slicesOf(root).length, 1);
          assert.equal(
            runtime.store.db
              .prepare('SELECT status FROM run_follow_through WHERE sourceRunId=?')
              .get(root)?.status,
            'cancelled',
          );
        }
      });
});

test('a request interrupted by a restart reuses its published page in a checked same-root outcome without publishing again', async (t) => {
  const options = { pages: { appOrigin: 'https://botroom.example' } };
  const first = await boot(
    t,
    scripted(({ n }) =>
      n === 0
        ? { tool: ['publish_page', { title: 'Answer', markdown: '# Answer\n\n42' }] }
        : { text: 'Page made.' },
    ),
    options,
  );
  const bot = first.runtime.createBot({ name: 'Slicer' }),
    chat = await first.runtime.createChat(bot.id);
  await (await ask(first.runtime, chat, 'Put the answer 42 in a page.')).wait(ctx);
  const root = first.runtime.store.latestRun(chat.id)!;
  const published = first.runtime.pages.list('owner')[0]!;
  assert.equal(first.runtime.pages.versions(published.id).length, 1);
  first.runtime.store.markLabels(root.rootRunId, {
    integrity: 'untrusted',
    confidentiality: 'private',
    sources: [{ kind: 'web', id: 'page', name: 'A page', at: Date.now() }],
  });
  first.runtime.store.db
    .prepare(
      "UPDATE runs SET status='running', requestId='lost-in-the-restart', deadline=? WHERE id=?",
    )
    .run(Date.now() + 600_000, root.id);
  await first.close();
  const inputs: (string | undefined)[] = [];
  const second = await boot(
    t,
    scripted(({ input, last }) => {
      inputs.push(input);
      return last?.role === 'toolResult' && last.toolName === 'run_outcome'
        ? { text: 'Back at it.' }
        : {
            tool: [
              'run_outcome',
              { outcome: 'done', reason: 'The page exists', evidence: published.link },
            ],
          };
    }),
    options,
    first.dir,
  );
  await until(
    () =>
      second.runtime.store.slicesOf(root.rootRunId).length === 2 &&
      second.runtime.store.latestRun(chat.id)!.status === 'completed',
    'the new slice',
  );
  const [original, resumed] = second.runtime.store.slicesOf(root.rootRunId);
  assert.equal(original!.status, 'interrupted');
  assert.equal(resumed!.rootRunId, root.rootRunId);
  assert.equal(
    second.runtime.store.readLabels(root.rootRunId)?.integrity,
    'untrusted',
    'the mark carried over the restart',
  );
  assert.match(
    inputs.at(-1)!,
    /A restart or a lost connection cut the last slice off|stopped without run_outcome/,
  );
  if (inputs.at(-1)!.includes('stopped without run_outcome')) {
    assert.equal(
      second.runtime.store.db
        .prepare('SELECT reason FROM run_follow_through_meta WHERE sourceRunId=?')
        .get(root.id)?.reason,
      'missing_outcome',
    );
    assert.equal(
      second.runtime.store.db
        .prepare('SELECT 1 FROM run_follow_through_slices WHERE sourceRunId=?')
        .get(root.id),
      undefined,
      'restart cannot relabel an already owed repair as a generic new attempt',
    );
  }
  assert.equal(second.runtime.workItems.outcomeFor(resumed!.id)?.outcome, 'done');
  assert.deepEqual(
    second.runtime.pages.list('owner').map((page) => page.id),
    [published.id],
  );
  assert.equal(second.runtime.pages.versions(published.id).length, 1);
});

test('a budget handoff survives a busy side turn past ten seconds and restart without repeating its page', async (t) => {
  for (const boundary of [
    'pending-restart',
    'before-record-restart',
    'same-root-supersedes',
    'deadline-owned-helper',
  ])
    await t.test(boundary, async (t) => {
      let release!: () => void;
      const barrier = new Promise<void>((resolve) => {
        release = resolve;
      });
      t.after(() => release());
      let sideBusy = false;
      const options = { pages: { appOrigin: 'https://botroom.example' } };
      const first = await boot(
        t,
        scripted(
          ({ n, input, last }) => {
            if (input?.includes('Botroom helper result'))
              return last?.role === 'toolResult' && last.toolName === 'run_outcome'
                ? { text: 'The helper checked the original page.' }
                : {
                    tool: [
                      'run_outcome',
                      {
                        outcome: 'done',
                        reason: 'The helper checked the original page.',
                        evidence: first.runtime.pages.list('owner')[0]!.link,
                      },
                    ],
                  };
            if (input?.includes('replace original'))
              return last?.role === 'toolResult' && last.toolName === 'run_outcome'
                ? { text: 'The original page is checked.' }
                : {
                    tool: [
                      'run_outcome',
                      {
                        outcome: 'done',
                        reason: 'The original page exists',
                        evidence: 'The saved page receipt is present.',
                      },
                    ],
                  };
            if (input?.includes('side question'))
              return last?.role === 'toolResult' && last.toolName === 'run_outcome'
                ? { text: 'The side answer is 4.' }
                : {
                    tool: [
                      'run_outcome',
                      { outcome: 'done', reason: 'Arithmetic checked', evidence: '2 + 2 = 4' },
                    ],
                  };
            if (n === 0)
              return { tool: ['publish_page', { title: 'Answer', markdown: '# Answer\n\n42' }] };
            if (boundary === 'deadline-owned-helper')
              return { text: 'The page needs its final check.' };
            return refused(last)
              ? { text: 'The page exists. I will check it.' }
              : { tool: ['calculate', { expression: `${n}+1` }] };
          },
          async ({ input, last }) => {
            if (
              boundary === 'deadline-owned-helper' &&
              !input?.includes('side question') &&
              last?.role === 'toolResult' &&
              last.toolName === 'publish_page'
            )
              await wait(800);
            if (
              input?.includes('side question') &&
              last?.role === 'toolResult' &&
              last.toolName === 'run_outcome'
            ) {
              sideBusy = true;
              await barrier;
            }
          },
        ),
        options,
      );
      const bot = first.runtime.createBot({ name: 'Slicer' });
      const chat = await first.runtime.desks.ensure(bot.id, 'owner');
      let helperId = '',
        helperChatId = '';
      if (boundary === 'deadline-owned-helper') {
        const begin = first.runtime.store.beginRun.bind(first.runtime.store);
        let initial = true;
        first.runtime.store.beginRun = (...args) => {
          const run = begin(...args);
          if (!initial) return run;
          initial = false;
          first.runtime.store.db
            .prepare('UPDATE runs SET deadline=? WHERE id=?')
            .run(Date.now() + 400, run.id);
          return first.runtime.store.run(run.chatId)!;
        };
        const child = await first.runtime.createChat(bot.id, 'Helper: check page', null, 'owner');
        helperChatId = child.id;
        first.runtime.store.setThread(child.id, bot.id, 'helper', 'account:owner');
        first.runtime.store.db.function('open_late_helper', (source) => {
          const sourceRunId = String(source);
          assert.equal(
            first.runtime.store.db
              .prepare('SELECT status FROM run_follow_through WHERE sourceRunId=?')
              .get(sourceRunId)?.status,
            'pending',
          );
          helperId = first.runtime.helpers.open({
            childChatId: child.id,
            deskChatId: chat.id,
            parentRunId: sourceRunId,
            rootRunId: sourceRunId,
            requester: 'owner',
            goal: 'Check the existing page',
            mode: 'background',
          });
          return 1;
        });
        first.runtime.store.db
          .exec(`CREATE TRIGGER late_helper AFTER UPDATE OF status ON run_follow_through
          WHEN NEW.status='pending' AND EXISTS (SELECT 1 FROM run_follow_through_slices WHERE sourceRunId=NEW.sourceRunId AND cause='deadline')
          BEGIN SELECT open_late_helper(NEW.sourceRunId); END`);
      }
      await (
        await ask(first.runtime, chat, 'Work through the calculations and make a page.')
      ).wait(ctx);
      const root = first.runtime.store.latestRun(chat.id)!;
      if (boundary === 'deadline-owned-helper') {
        await until(() => helperId, 'the late helper owner');
        assert.equal(
          first.runtime.store.sliceToolCalls(root.id),
          1,
          'the deadline case needs no 50-tool script',
        );
        assert.equal(
          first.runtime.store.db
            .prepare('SELECT cause FROM run_follow_through_slices WHERE sourceRunId=?')
            .get(root.id)?.cause,
          'deadline',
        );
        await until(
          () =>
            first.runtime.store.db
              .prepare('SELECT status FROM run_follow_through WHERE sourceRunId=?')
              .get(root.id)?.status !== 'pending',
          'the helper to own the next step',
        );
        const page = first.runtime.pages.list('owner')[0]!;
        first.runtime.helpers.report(
          helperChatId,
          { runId: root.id, account: 'owner' },
          {
            status: 'completed',
            summary: 'The existing page contains 42.',
            findings: [],
            limitations: [],
          },
        );
        await until(
          () =>
            first.runtime.store
              .slicesOf(root.id)
              .some((run) => first.runtime.workItems.outcomeFor(run.id)?.outcome === 'done'),
          'the owned helper result to finish the original request',
        );
        assert.equal(first.runtime.store.slicesOf(root.id).length, 2);
        assert.equal(first.runtime.pages.versions(page.id).length, 1);
        assert.equal(
          first.runtime.store.db
            .prepare(
              "SELECT COUNT(*) AS n FROM delivery_receipts WHERE source='helper' AND sourceId=?",
            )
            .get(`helper-result-${helperId}`)!.n,
          1,
        );
        const notices = first.runtime.store.db
          .prepare("SELECT payloadJson FROM journal_entries WHERE chatId=? AND kind='outcome'")
          .all(chat.id);
        assert.equal(
          notices.some((row) =>
            /permission record is unavailable|request because it stopped/.test(
              JSON.parse(String(row.payloadJson)).text,
            ),
          ),
          false,
          'an owned helper result must not report lost authority',
        );
        assert.equal(
          first.runtime.store.db
            .prepare('SELECT status FROM run_follow_through WHERE sourceRunId=?')
            .get(root.id)?.status,
          'superseded',
        );
        return;
      }
      const side = await ask(first.runtime, chat, 'A side question: what is 2 + 2?');
      await until(() => sideBusy, 'the busy side turn');
      const page = first.runtime.pages.list('owner')[0]!;
      await wait(10_300);
      assert.equal(first.runtime.store.slicesOf(root.id).length, 1);
      assert.equal(
        first.runtime.store.db
          .prepare('SELECT status FROM run_follow_through WHERE sourceRunId=?')
          .get(root.id)?.status,
        'pending',
        'the old bounded poll drops this obligation after ten seconds',
      );
      if (boundary === 'same-root-supersedes') {
        release();
        await side.wait(ctx);
        await (
          await first.runtime.submit(
            chat.id,
            'replace original: check the existing page',
            'replacement-original',
            { rootRunId: root.id },
            { source: 'internal', account: 'owner' },
          )
        ).wait(ctx);
        await until(
          () =>
            first.runtime.store.db
              .prepare('SELECT status FROM run_follow_through WHERE sourceRunId=?')
              .get(root.id)?.status === 'superseded',
          'precise same-root supersession',
        );
        assert.equal(first.runtime.store.slicesOf(root.id).length, 2);
        assert.equal(first.runtime.pages.versions(page.id).length, 1);
        assert.equal(
          first.runtime.store.db
            .prepare('SELECT COUNT(DISTINCT rootRunId) AS n FROM runs WHERE chatId=?')
            .get(chat.id)!.n,
          2,
        );
        return;
      }
      if (boundary === 'before-record-restart') {
        first.runtime.store.db
          .prepare('DELETE FROM run_follow_through_slices WHERE sourceRunId=?')
          .run(root.id);
        first.runtime.store.db
          .prepare("UPDATE run_follow_through SET status='observing' WHERE sourceRunId=?")
          .run(root.id);
        first.runtime.store.db
          .prepare(
            "UPDATE run_follow_through_meta SET reason='missing_outcome' WHERE sourceRunId=?",
          )
          .run(root.id);
        first.runtime.store.db
          .prepare("UPDATE runs SET status='running',requestId='lost-at-crash' WHERE id=?")
          .run(root.id);
      }
      const closing = first.close();
      release();
      await side.wait(ctx).catch(() => {});
      await closing;
      const second = await boot(
        t,
        scripted(({ last }) =>
          last?.role === 'toolResult' && last.toolName === 'run_outcome'
            ? { text: 'The original page is checked.' }
            : {
                tool: [
                  'run_outcome',
                  { outcome: 'done', reason: 'The original page exists', evidence: page.link },
                ],
              },
        ),
        options,
        first.dir,
      );
      await until(
        () =>
          second.runtime.store
            .slicesOf(root.id)
            .some((run) => second.runtime.workItems.outcomeFor(run.id)?.outcome === 'done'),
        'the original request to finish after restart',
      );
      const runs = second.runtime.store.slicesOf(root.id);
      assert.equal(runs.length, 2);
      assert.equal(runs[1]!.requestId, `slice-${root.id}-after-${root.id}`);
      assert.equal(second.runtime.pages.versions(page.id).length, 1);
      assert.equal(second.runtime.pages.list('owner').length, 1);
      assert.equal(
        second.runtime.store.db
          .prepare('SELECT COUNT(DISTINCT rootRunId) AS n FROM runs WHERE chatId=?')
          .get(chat.id)!.n,
        2,
      );
      await second.close();
      let repeated = 0;
      const third = await boot(
        t,
        scripted(() => {
          repeated++;
          return { text: 'Must not run.' };
        }),
        options,
        first.dir,
      );
      await wait(1200);
      assert.equal(repeated, 0);
      assert.equal(third.runtime.store.slicesOf(root.id).length, 2);
    });
});

test('a failed later slice is found by the doctor under its root, and is never sent again', async (t) => {
  const { runtime } = await boot(
    t,
    scripted(
      longWork(60, ({ users }) =>
        users.length >= 2 ? { error: '529 Provider at capacity' } : null,
      ),
    ),
  );
  const bot = runtime.createBot({ name: 'Slicer' }),
    chat = await runtime.createChat(bot.id);
  await (await ask(runtime, chat, 'work through all of it')).wait(ctx);
  await until(
    () =>
      runtime.store.latestRun(chat.id)?.status === 'failed' && slicesOf(runtime, chat).length === 2,
    'the later slice to fail',
  );
  const failed = runtime.store.latestRun(chat.id)!;
  assert.notEqual(failed.id, failed.rootRunId);
  await runtime.doctor.scan();
  const found = runtime.store.db.prepare('SELECT * FROM doctor_cases WHERE runId=?').get(failed.id);
  assert.ok(found, 'a case for the failed slice');
  assert.equal(found.status, 'not_retried', 'a slice is not a message to send again');
});

test("reaching the person's spend limit ends the request with the limit's plain reason and the next step", async (t) => {
  let capReached = false;
  const { runtime } = await boot(t, scripted(longWork(1000, () => null)), {
    beforeAdmission: ({ requestId }) => {
      if (capReached && requestId.startsWith('slice-')) throw new OverallLimitError(5_000_000);
    },
  });
  const bot = runtime.createBot({ name: 'Slicer' }),
    chat = await runtime.desks.ensure(bot.id, 'owner');
  capReached = true;
  await (await ask(runtime, chat, 'work for a long time')).wait(ctx);
  await until(
    () =>
      runtime.store.db
        .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=? AND kind='outcome'")
        .get(chat.id)!.n === 1,
    'the line',
  );
  const line = JSON.parse(
    runtime.store.db
      .prepare("SELECT payloadJson FROM journal_entries WHERE chatId=? AND kind='outcome'")
      .get(chat.id)!.payloadJson as string,
  ).text;
  assert.match(line, /overall monthly limit of \$5\.00 is used up/, 'the plain reason');
  assert.match(line, /Raise it in Settings → Usage & limits/, "the limit's own next step");
  assert.match(line, /Say continue/, 'and how to go on');
  assert.equal(slicesOf(runtime, chat).length, 1, 'no slice followed');
});

test('a next slice renews the lease its task holds, so the bot never asks for its computer again (D-689)', async (t) => {
  const timeouts: (number | null)[] = [];
  const cloudProvider = {
    async list() {
      return [];
    },
    async create({ labels }: { labels?: Record<string, string | undefined> }) {
      return { id: 'vm-1', state: 'running', labels };
    },
    async inspect() {
      return { id: 'vm-1', state: 'running' };
    },
    async validate() {},
    async setTimeout(_id: string | null, ms: number | null) {
      timeouts.push(ms);
    },
    async resume() {
      return { id: 'vm-1', state: 'running' };
    },
    async pause() {},
    async snapshot() {
      return { id: 'snap' };
    },
    async act() {
      return { ok: true };
    },
  } as unknown as NonNullable<RuntimeOptions['cloudProvider']>;
  let held: ReturnType<Runtime['cloud']['acquire']> | null = null,
    runtime: Runtime;
  const plan = longWork(60, ({ n, last }) => {
    if (n === 0 && !held && !refused(last))
      held = runtime.cloud.acquire({ chatId: chat.id, requestId: 'task-computer' });
    return null;
  });
  let chat: Awaited<ReturnType<Runtime['createChat']>>;
  ({ runtime } = await boot(t, scripted(plan), {
    cloudProvider,
    cloudConfig: {
      enabled: true,
      apiKey: 'test-only-not-real',
      budgetMinutes: 100,
      allowedBots: [],
    },
  }));
  const bot = runtime.createBot({ name: 'Slicer' });
  runtime.cloud.allowedBots.push(bot.id);
  chat = await runtime.createChat(bot.id);
  await (await ask(runtime, chat, 'work through all of it')).wait(ctx);
  const lease = await (held as Promise<LeaseGrant> | null);
  assert.equal(lease!.status, 'leased');
  const before = timeouts.length;
  await settled(runtime, chat, 2);
  assert.ok(
    timeouts.length > before,
    'the second slice renewed the lease on the provider without a cloud_acquire',
  );
  const binding = runtime.store.db
    .prepare('SELECT lease FROM cloud_bindings WHERE id=?')
    .get(lease!.jobId);
  assert.ok(
    JSON.parse(binding!.lease as string).deadline > lease!.deadline,
    'and the stored lease has the new deadline',
  );
});
