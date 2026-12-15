import test from 'node:test';
import assert from 'node:assert/strict';
import { attachIndexedMail } from '../../evals/replay/mail-fixtures.ts';
import { fixture, helperRow, until, wakes } from '../support/helper-background-fixture.ts';
import type { Fixture, ModelCall, Step } from '../support/helper-background-fixture.ts';

const RENEWAL = {
  message_id: '00112233-4455-4677-8899-aabbccddeeff',
  subject: 'Your Rainbox subscription renews on 30 November 2026',
  from: 'billing@rainbox.example',
  date: '2026-11-09',
};
const ACCOUNTS = { 'family@example.test': [RENEWAL], 'work@example.test': [RENEWAL] };
const KEY = { keySecret: 'helper-findings-key-secret-long-enough-01' };

const searchesMail =
  (citation: string) =>
  (call: ModelCall): Step => {
    if (call.step === 0) return { tool: ['mail_accounts', {}] };
    if (call.step === 1)
      return {
        tool: [
          'mail_search',
          {
            accountIds: [...call.results[0]!.text.matchAll(/mail_[\w-]{20,}/g)].map((m) => m[0]),
            freshness: 'indexed',
            query: { text: 'Rainbox' },
          },
        ],
      };
    if (call.step === 2)
      return {
        tool: [
          'helper_report',
          {
            status: 'completed',
            summary: 'Two mailboxes each hold a Rainbox renewal for 30 November 2026.',
            findings: ['family@example.test', 'work@example.test'].map((email) => ({
              text: `${email} has a Rainbox renewal email for 30 November 2026.`,
              citation,
            })),
          },
        ],
      };
    return { text: 'Reported.' };
  };

async function handOff(t: Parameters<typeof fixture>[0], citation: string): Promise<Fixture> {
  const f = await fixture(t, null, undefined, KEY);
  attachIndexedMail(f.runtime as never, { accounts: ACCOUNTS });
  f.script.helper = searchesMail(citation);
  f.script.parent = (call) =>
    call.step === 0 && !/Botroom helper result/.test(call.input)
      ? {
          tool: [
            'helper_run',
            {
              task: 'Find each Rainbox subscription in the mailboxes.',
              model: { provider: 'openai', id: 'gpt-4.1' },
            },
          ],
        }
      : { text: 'Done.' };
  await f.send('Cancel my Rainbox subscription.');
  assert.ok(await until(() => wakes(f.runtime, f.desk.id).length === 1));
  return f;
}

const resultTurn = (f: Fixture) =>
  f.log.find((call) => !call.helper && /Botroom helper result/.test(call.input))!.input;

test('a fact a helper found in a tool result reaches its bot as a finding cited by that tool', async (t) => {
  const f = await handOff(t, 'tool:mail_search');
  const [row] = f.runtime.store.db.prepare('SELECT childChatId FROM helper_runs').all() as {
    childChatId: string;
  }[];
  assert.equal(helperRow(f.runtime, row!.childChatId)!.status, 'completed');
  const input = resultTurn(f);
  for (const email of ['family@example.test', 'work@example.test'])
    assert.ok(input.includes(`${email} has a Rainbox renewal`), `${email} reaches the bot`);
  assert.match(input, /"citation":"tool:mail_search"/);
});

test('a finding cited by a tool the helper does not hold is refused', async (t) => {
  const f = await handOff(t, 'tool:ask_user');
  const [row] = f.runtime.store.db.prepare('SELECT childChatId FROM helper_runs').all() as {
    childChatId: string;
  }[];
  assert.equal(helperRow(f.runtime, row!.childChatId)!.errorCode, 'schema');
  assert.doesNotMatch(resultTurn(f), /work@example\.test has a Rainbox renewal/);
});
