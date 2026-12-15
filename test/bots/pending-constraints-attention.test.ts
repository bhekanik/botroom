import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../server/runtime/compose.ts';
import { LUNA, scripted } from '../support/message-actions-fixture.ts';

let shared: { runtime: Awaited<ReturnType<typeof createRuntime>>; dir: string } | undefined;
after(async () => {
  if (shared) {
    await shared.runtime.close();
    await rm(shared.dir, { recursive: true, force: true });
  }
});

test('desk chats hydrate pending constraints even after newer task chats exist, with cross-bot isolation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pending-constraints-attention-'));
  const runtime = await createRuntime(dir, {
    models: scripted([], { current: () => undefined })!,
    modelChoices: [LUNA],
  });
  shared = { runtime, dir };

  const devBot = runtime.createBot({ name: 'DevBot', instructions: 'Dev assistant.' }, 'owner');
  const butlerBot = runtime.createBot(
    { name: 'ButlerBot', instructions: 'Personal assistant.' },
    'owner',
  );
  const devDesk = await runtime.desks.ensure(devBot.id, 'owner');
  const butlerDesk = await runtime.desks.ensure(butlerBot.id, 'owner');

  const futureIso = new Date(Date.now() + 60_000).toISOString();
  const devTask = await runtime.createChat(devBot.id, 'Scheduled PR watch', null, 'owner');
  runtime.store.setThread(devTask.id, devBot.id, 'task', 'account:owner');
  runtime.store.db.prepare('UPDATE chats SET created=? WHERE id=?').run(futureIso, devTask.id);

  const butlerTask = await runtime.createChat(butlerBot.id, 'Morning sweep', null, 'owner');
  runtime.store.setThread(butlerTask.id, butlerBot.id, 'task', 'account:owner');
  runtime.store.db.prepare('UPDATE chats SET created=? WHERE id=?').run(futureIso, butlerTask.id);

  const devRuleText =
    'Do not call computer_run or gh CLI during scheduled runs of GitHub PR watch (acme/mail-cli, acme/music-cli).';
  const devProposal = runtime.constraints.addFromDream(
    devBot.id,
    'owner',
    { text: devRuleText, kind: 'do_not' },
    'dream-dev-1',
  ).constraint;

  const butlerRuleOne = 'Never reschedule family calendar blocks without confirmation.';
  const butlerRuleTwo = 'Check quiet hours before sending non-urgent reminders.';
  const butlerProposalOne = runtime.constraints.addFromDream(
    butlerBot.id,
    'owner',
    { text: butlerRuleOne, kind: 'do_not' },
    'dream-butler-1',
  ).constraint;

  const now = Date.now();
  const nonDreamId = 'non-dream-rule-2';
  runtime.store.db
    .prepare(
      'INSERT INTO constraints(id,botId,account,text,kind,source,status,revision,created,updated,targetKind,targetId,quote) VALUES (?,?,?,?,?,?,?,?,?,?,NULL,NULL,NULL)',
    )
    .run(
      nonDreamId,
      butlerBot.id,
      'owner',
      butlerRuleTwo,
      'always',
      'review:manual',
      'pending',
      1,
      now + 1000,
      now + 1000,
    );

  const devSetting = runtime.settingCards.request({
    chatId: devDesk.id,
    requestId: 'req-setting-1',
    timezone: 'Europe/Berlin',
  });
  runtime.settingCards.answer({ id: devSetting.id, chatId: devDesk.id, timezone: 'Europe/Berlin' });

  const expiredPolicy = runtime.policy.request({
    chatId: devDesk.id,
    requestKey: 'req-expired-policy-1',
    deadline: now + 60_000,
    payload: {
      kind: 'tool',
      tool: 'github_create_issue',
      review: { title: 'Expired GitHub write' },
    },
  });
  runtime.store.db
    .prepare('UPDATE policy_cards SET deadline=? WHERE id=?')
    .run(now - 10_000, expiredPolicy.id);
  assert.ok(expiredPolicy.id);

  const devSnap = await runtime.snapshot(devDesk.id, 'owner');
  assert.deepEqual(
    devSnap.constraintProposals.map((item) => ({
      id: item.id,
      text: item.text,
      status: item.status,
    })),
    [{ id: devProposal.id, text: devRuleText, status: 'pending' }],
  );
  assert.deepEqual(
    (devSnap.userRequests?.requests ?? [])
      .filter((req) => req.status === 'pending')
      .map((req) => ({ id: req.id, title: req.title })),
    [{ id: `constraint-${devProposal.id}`, title: devRuleText }],
  );

  const devTaskSnap = await runtime.snapshot(devTask.id, 'owner');
  assert.deepEqual(devTaskSnap.constraintProposals, []);

  const butlerSnap = await runtime.snapshot(butlerDesk.id, 'owner');
  assert.deepEqual(
    butlerSnap.constraintProposals.map((item) => item.id).sort(),
    [butlerProposalOne.id, nonDreamId].sort(),
  );
  assert.deepEqual(
    (butlerSnap.userRequests?.requests ?? [])
      .filter((req) => req.status === 'pending')
      .map((req) => req.id)
      .sort(),
    [`constraint-${butlerProposalOne.id}`, `constraint-${nonDreamId}`].sort(),
  );

  const attention = runtime.attention.pending();
  const devAttention = attention.filter(
    (item) => item.chatId === devDesk.id && item.kind === 'input',
  );
  assert.equal(devAttention.length, 1);
  assert.equal(devAttention[0]?.target, `constraint-${devProposal.id}`);
  assert.equal(devAttention[0]?.body, devRuleText);
  assert.equal(devAttention[0]?.priority, 'passive');

  const butlerAttention = attention.filter(
    (item) => item.chatId === butlerDesk.id && item.kind === 'input',
  );
  assert.deepEqual(
    butlerAttention.map((item) => ({
      target: item.target,
      body: item.body,
      priority: item.priority,
    })),
    [
      {
        target: `constraint-${butlerProposalOne.id}`,
        body: butlerRuleOne,
        priority: 'passive',
      },
      {
        target: `constraint-${nonDreamId}`,
        body: butlerRuleTwo,
        priority: 'passive',
      },
    ],
  );

  assert.equal(
    devSnap.constraintProposals.some(
      (item) => item.id === butlerProposalOne.id || item.id === nonDreamId,
    ),
    false,
  );
  assert.equal(
    butlerSnap.constraintProposals.some((item) => item.id === devProposal.id),
    false,
  );
  assert.equal(runtime.constraints.pending(devDesk.id, 'owner').length, 1);
  assert.equal(runtime.constraints.pending(butlerDesk.id, 'owner').length, 2);
});
