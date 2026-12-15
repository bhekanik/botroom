import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fixture,
  helperChats,
  helperRow,
  toolResults,
  until,
} from '../support/helper-background-fixture.ts';
import { MAIN_BOT_TOOLS } from '../../server/work/index.ts';
import type { Fixture, ModelCall, Step } from '../support/helper-background-fixture.ts';
import type { TestContext } from 'node:test';

const T = { timeout: 60_000 };
const LUNA = { provider: 'openai', id: 'gpt-6-luna', name: 'GPT-6 Luna', input: ['text'] };
const SOL = { provider: 'openai', id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', input: ['text'] };
const ON_LUNA = { provider: 'openai', id: 'gpt-6-luna' };
const PAID = { provider: 'openrouter', id: 'x-ai/grok-4.7' };
const FIRST = 'Can you access my documents at https://documents.example.com/dashboard';
const SECOND = 'Get one document. Just to check if you can';
const ANSWER = 'I saved it as paperless in the vault';
const BRIEF = 'Open one document from the documents site. Done is one document title.';

async function documents(t: TestContext) {
  const f = await fixture(t, null, [SOL, LUNA]);
  f.runtime.store.db
    .prepare('UPDATE bots SET provider=?, model=? WHERE id=?')
    .run(SOL.provider, SOL.id, f.bot.id);
  Object.assign(f.runtime.openrouter, {
    catalog: async () => null,
    choices: () => [
      { ...PAID, name: 'Grok 4.7', input: ['text'], payPerUse: true, lab: 'x-ai', price: {} },
    ],
  });
  return f;
}
const rows = (f: Fixture) =>
  f.runtime.store.db.prepare('SELECT * FROM helper_runs ORDER BY createdAt, rowid').all() as {
    childChatId: string;
    parentRunId: string;
    rootRunId: string;
    authorityJson: string;
    modelJson: string;
    startedBy: string;
    trailJson: string | null;
    round: number;
    status: string;
    errorCode: string | null;
  }[];
const parentCalls = (f: Fixture) => f.log.filter((call) => !call.helper);
const helperCalls = (f: Fixture) => f.log.filter((call) => call.helper);
const reply = (text: string): Step => ({ text });
const result = (call: ModelCall) => /Botroom helper result/.test(call.input);

function handsOver(after: (call: ModelCall) => Step | undefined = () => undefined) {
  return (call: ModelCall): Step | undefined => {
    const later = after(call);
    if (later) return later;
    if (call.input.includes(SECOND))
      return call.step === 0
        ? { tool: ['datetime', {}] }
        : call.step === 1
          ? { tool: ['helper_run', { task: BRIEF, model: ON_LUNA }] }
          : reply('A helper is on it.');
    if (call.input.includes(FIRST)) return reply('Let me look.');
    return undefined;
  };
}

test(
  'a helper gets the person words verbatim, the brief as a hypothesis, the raw trail and the chosen model, with the same authority and no way to the person',
  T,
  async (t) => {
    const f = await documents(t);
    f.script.helper = (call) =>
      call.step === 0
        ? {
            tool: [
              'ask_user',
              {
                questions: [{ question: 'Login?', options: [] }],
                kind: 'missing_fact',
                tried: ['No secret saved'],
              },
            ],
          }
        : call.step === 1
          ? { tool: ['helper_report', { status: 'completed', summary: 'Opened document 1.' }] }
          : reply('Reported.');
    f.script.parent = handsOver((call) => (result(call) ? reply('Done.') : undefined));
    await f.send(FIRST);
    await f.send(SECOND);
    const [started] = (await toolResults(f.runtime, f.desk.id, 'helper_run')) as [string];
    assert.match(started, /"status": ?"started"/);
    assert.match(started, /GPT-6 Luna/);
    assert.ok(await until(() => parentCalls(f).some(result)));
    const [row] = rows(f);
    assert.deepEqual(JSON.parse(row!.modelJson), {
      provider: 'openai',
      model: 'gpt-6-luna',
      name: 'GPT-6 Luna',
    });
    assert.equal(row!.startedBy, 'bot');
    const asking = f.runtime.store.db
      .prepare('SELECT chatId FROM runs WHERE id=?')
      .get(row!.parentRunId) as { chatId: string };
    assert.equal(asking.chatId, f.desk.id, 'the row names the run that started it');
    const authority = JSON.parse(row!.authorityJson);
    assert.equal(authority.kind, 'helper');
    assert.equal(authority.authority, 'act', 'the main thread authority, not read only');
    assert.deepEqual(authority.principals, [f.bot.id], 'no new principal');
    for (const name of MAIN_BOT_TOOLS)
      assert.equal(name in authority.tools, false, `${name} stays with the main bot`);
    for (const name of ['web_read', 'helper_report', 'helper_run', 'journal_search'])
      assert.ok(name in authority.tools, `${name} is the main bot's to share`);
    const first = helperCalls(f)[0]!;
    assert.equal(first.model, 'gpt-6-luna', 'the helper runs on the model the bot chose');
    assert.ok(parentCalls(f).every((call) => call.model === 'gpt-6.1-sol'));
    assert.ok(first.input.includes(JSON.stringify([FIRST, SECOND])), 'the person words, verbatim');
    assert.match(first.input, /treat it as a hypothesis/);
    assert.ok(first.input.includes(JSON.stringify(BRIEF)));
    assert.match(first.input, /"tool":"datetime"/, 'the raw trail of the main thread');
    const [refused] = (await toolResults(f.runtime, row!.childChatId, 'ask_user')) as [string];
    assert.match(refused, /stays with your main bot/);
    assert.equal(
      (
        f.runtime.store.db
          .prepare('SELECT COUNT(*) AS n FROM conversation_requests WHERE chatId=?')
          .get(row!.childChatId) as { n: number }
      ).n,
      0,
      'the helper raised no question for the person',
    );
  },
);

test(
  'a blocked helper asks through the main bot, and the person answer goes back to it on its model',
  T,
  async (t) => {
    const f = await documents(t);
    f.script.helper = (call) =>
      /passes on their answer/.test(call.input)
        ? call.step === 0
          ? {
              tool: [
                'helper_report',
                { status: 'completed', summary: 'Opened document 1 with the saved sign-in.' },
              ],
            }
          : reply('Reported.')
        : call.step === 0
          ? {
              tool: [
                'helper_report',
                { status: 'blocked', summary: 'Needs a sign-in.', nextAction: 'Which login?' },
              ],
            }
          : reply('Reported.');
    f.script.parent = handsOver((call) => {
      if (result(call))
        return /Opened document 1/.test(call.input)
          ? reply('Done: document 1.')
          : reply('Which login?');
      if (call.input.includes(ANSWER)) {
        const id = helperRow(f.runtime, helperChats(f.runtime)[0]!)!.id;
        return call.step === 0
          ? { tool: ['helper_steer', { message: ANSWER, helperRunId: id }] }
          : reply('Passed on.');
      }
      return undefined;
    });
    await f.send(FIRST);
    await f.send(SECOND);
    assert.ok(await until(() => parentCalls(f).some(result)));
    assert.match(parentCalls(f).find(result)!.input, /only you talk to them/);
    await f.send(ANSWER);
    const [steered] = (await toolResults(f.runtime, f.desk.id, 'helper_steer')) as [string];
    assert.match(steered, /"status": ?"passed_on"/);
    assert.ok(
      await until(() =>
        parentCalls(f).some((call) => /Opened document 1/.test(call.input) && call.step === 0),
      ),
      'the second report reaches the main bot',
    );
    const [row] = rows(f);
    assert.equal(row!.round, 1);
    assert.equal(row!.status, 'completed');
    const resumed = helperCalls(f).find((call) => /passes on their answer/.test(call.input))!;
    assert.equal(resumed.model, 'gpt-6-luna');
    assert.ok(resumed.input.includes(JSON.stringify(ANSWER)));
    const reports = f.runtime.store.db
      .prepare(
        "SELECT id,json_extract(payloadJson,'$.summary') AS summary FROM journal_entries WHERE chatId=? AND kind='helper_result' ORDER BY seq",
      )
      .all(f.desk.id);
    assert.deepEqual(
      reports.map((entry) => entry.summary),
      ['Needs a sign-in.', 'Opened document 1 with the saved sign-in.'],
    );
    const helperId = helperRow(f.runtime, helperChats(f.runtime)[0]!)!.id;
    assert.equal(reports[0]!.id, `helper-helper-${helperId}`);
  },
);

test(
  'a helper may start one level of helpers, counted on the request, and never on a paid model the person did not ask for',
  T,
  async (t) => {
    const f = await documents(t);
    const TASK = 'Read the documents login page';
    f.script.helper = (call) => {
      if (call.input.includes(JSON.stringify(BRIEF)))
        return call.step === 0
          ? { tool: ['helper_run', { task: TASK, model: PAID, mode: 'inline' }] }
          : call.step === 1
            ? { tool: ['helper_run', { task: TASK, model: ON_LUNA, mode: 'inline' }] }
            : call.step === 2
              ? { tool: ['helper_report', { status: 'completed', summary: 'A helper read it.' }] }
              : reply('Reported.');
      if (call.input.includes(JSON.stringify(TASK)))
        return call.step === 0
          ? { tool: ['helper_run', { task: 'Read it again', model: ON_LUNA, mode: 'inline' }] }
          : call.step === 1
            ? { tool: ['helper_report', { status: 'completed', summary: 'Login page read.' }] }
            : reply('Reported.');
      return undefined;
    };
    f.script.parent = handsOver((call) => (result(call) ? reply('Done.') : undefined));
    await f.send(FIRST);
    await f.send(SECOND);
    assert.ok(await until(() => parentCalls(f).some((c) => /A helper read it/.test(c.input))));
    const all = rows(f);
    assert.equal(all.length, 2, 'the paid start and a third level were both refused');
    const [worker, nested] = all as [(typeof all)[0], (typeof all)[0]];
    assert.equal(nested.rootRunId, worker.rootRunId, 'counted against the person request');
    assert.equal('helper_run' in JSON.parse(nested.authorityJson).tools, false);
    const [paid] = (await toolResults(f.runtime, worker.childChatId, 'helper_run')) as [string];
    assert.match(paid, /Grok 4\.7 is pay per use/);
    const [deeper] = (await toolResults(f.runtime, nested.childChatId, 'helper_run')) as [string];
    assert.doesNotMatch(deeper, /"status": ?"started"/);
  },
);

test('a stalled helper stops and hands its trail back to the main bot', T, async (t) => {
  const f = await documents(t);
  const search = ['journal_search', { query: 'documents sign-in' }] as const;
  f.script.helper = (call) => (call.step < 4 ? { tool: [...search] } : reply('Still looking.'));
  f.script.parent = handsOver((call) => (result(call) ? reply('It stalled.') : undefined));
  await f.send(SECOND);
  assert.ok(await until(() => parentCalls(f).some(result)));
  const [row] = rows(f);
  assert.equal(row!.status, 'failed');
  assert.equal(row!.errorCode, 'stalled');
  const trail = JSON.parse(row!.trailJson!);
  assert.equal(trail.length, 3);
  assert.equal(trail[0].tool, 'journal_search');
  const repeat = (await toolResults(f.runtime, row!.childChatId, 'journal_search')).at(-1)!;
  assert.match(repeat, /Stop now/);
  const delivered = parentCalls(f).find(result)!.input;
  assert.match(delivered, /stronger model/);
  assert.match(delivered, /"trail":\[\{"tool":"journal_search"/);
  assert.equal(rows(f).length, 1, 'a stalled helper does not start another helper');
});

test(
  'a stalled main thread hands the job to one fresh helper on its own model, with the person words and its trail',
  T,
  async (t) => {
    const f = await documents(t);
    const search = ['journal_search', { query: 'documents sign-in' }] as const;
    f.script.helper = (call) =>
      call.step === 0
        ? { tool: ['helper_report', { status: 'completed', summary: 'Found the sign-in.' }] }
        : reply('Reported.');
    f.script.parent = (call) => {
      if (result(call)) return call.step < 4 ? { tool: [...search] } : reply('Done.');
      if (!call.input.includes(SECOND)) return undefined;
      return call.step < 4 ? { tool: [...search] } : reply('Waiting.');
    };
    await f.send(SECOND);
    assert.ok(await until(() => parentCalls(f).some(result)));
    const [row] = rows(f);
    assert.equal(row!.startedBy, 'stall');
    assert.equal(JSON.parse(row!.modelJson).model, 'gpt-6.1-sol');
    const repeat = (await toolResults(f.runtime, f.desk.id, 'journal_search')).at(3)!;
    assert.match(repeat, /"status": ?"handed_over"/);
    assert.match(repeat, /without your conversation/);
    const first = helperCalls(f)[0]!;
    assert.ok(first.input.includes(JSON.stringify([SECOND])), 'the person words, verbatim');
    assert.match(first.input, /same journal_search call 4 times in a row/);
    assert.match(first.input, /"tool":"journal_search"/);
    assert.ok(
      await until(
        async () => (await toolResults(f.runtime, f.desk.id, 'journal_search')).length === 8,
      ),
    );
    assert.equal(rows(f).length, 1, 'one hand-off per request');
  },
);

test('ask_user needs a kind, and a fact or decision ask lists what was tried', T, async (t) => {
  const asks = [
    [{ questions: [{ question: 'Which login?', options: [] }] }, /kind/],
    [
      { questions: [{ question: 'Which one?', options: [] }], kind: 'decision', tried: [] },
      /List what you tried/,
    ],
    [
      { questions: [{ question: 'Which login?', options: [] }], kind: 'credential' },
      /needs_input|ask_in_reply/,
    ],
  ] as const;
  for (const [args, expected] of asks)
    await t.test(String(expected), async (t) => {
      const f = await documents(t);
      f.script.parent = (call) =>
        call.step === 0 ? { tool: ['ask_user', args] } : reply('Asked.');
      await f.send(SECOND);
      const [asked] = (await toolResults(f.runtime, f.desk.id, 'ask_user')) as [string];
      assert.match(asked, expected);
      assert.equal(helperChats(f.runtime).length, 0, 'an ask starts no helper');
    });
});
