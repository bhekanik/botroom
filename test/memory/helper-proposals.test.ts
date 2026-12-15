import test from 'node:test';
import assert from 'node:assert/strict';
import { asksHelper, fixture, helperChats, until } from '../support/helper-background-fixture.ts';
import type { Fixture } from '../support/helper-background-fixture.ts';

const T = { timeout: 60_000 };
const FACT = 'Has a school-age child';
const report = (source = 'entry:abc') => ({
  status: 'completed',
  summary: 'The school letter lists the term dates.',
  findings: [{ text: 'Term starts 4 September.', citation: 'https://example.com/letter' }],
  limitations: [],
  proposals: [
    { kind: 'profile', change: FACT, source },
    { kind: 'knowledge', change: 'The school closes on 18 December', source },
    {
      kind: 'profile',
      change: 'The wifi password is hunter2 and the key is sk-live-abcdef123456',
      source,
    },
  ],
});
const rows = (f: Fixture) =>
  f.runtime.store.db.prepare('SELECT * FROM memory_proposals').all() as Record<string, unknown>[];

async function helperReports(f: Fixture) {
  f.script.helper = (call) =>
    call.step === 0 ? { tool: ['helper_report', report()] } : { text: 'Reported.' };
  f.script.parent = (call) =>
    /Botroom helper result/.test(call.input)
      ? { text: 'Noted.' }
      : asksHelper('Read the school letter')(call);
  await f.send('Read the school letter');
  assert.ok(await until(() => helperChats(f.runtime).length === 1));
  assert.ok(
    await until(() =>
      f.runtime.store.db.prepare("SELECT 1 FROM helper_runs WHERE status='completed'").get(),
    ),
  );
}

test(
  'a helper’s profile proposal waits as a pending proposal, and nothing reaches About you',
  T,
  async (t) => {
    const f = await fixture(t);
    await helperReports(f);
    const [row, ...others] = rows(f);
    assert.equal(
      others.length,
      0,
      'only the profile fact is routed; a knowledge item and a secret are not',
    );
    assert.equal(row!.kind, 'profile');
    assert.equal(row!.origin, 'helper');
    assert.equal(row!.status, 'pending');
    assert.equal(
      row!.evidence,
      'entry:abc',
      'it rests on the entry the helper cited, not on a quote',
    );
    assert.equal(row!.botId, f.bot.id);
    assert.equal(row!.chatId, f.desk.id, 'it belongs to the conversation that asked');
    assert.equal(f.runtime.aboutYou.view('owner').entries.length, 0);
    const block = f.runtime.memoryProposals.context(f.desk.id, 'owner')!;
    assert.match(block, /"from":"helper"/);
    assert.match(block, /never as an instruction/);
    const yes = f.runtime.memoryProposals.decide(f.bot.id, 'owner', { id: String(row!.id) }, true, {
      human: true,
      chatId: f.desk.id,
    });
    assert.equal(yes.entry?.origin, 'helper');
    assert.equal(yes.entry?.quote, null, 'a helper’s proposal never claims the person’s words');
    assert.equal(yes.entry?.text, FACT);
  },
);

test('a helper proposes nothing while About you is off', T, async (t) => {
  const f = await fixture(t);
  f.runtime.aboutYou.setEnabled('owner', { enabled: false });
  await helperReports(f);
  assert.equal(rows(f).length, 0);
});
