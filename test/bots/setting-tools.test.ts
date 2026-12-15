import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Type } from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { ORDINARY_SETTINGS, TRUST_SETTINGS } from '../../server/application/index.ts';
import { settingTools } from '../../server/bots/setting-tools.ts';
import { fake as standIn } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { Access } from '../../server/access/index.ts';

type Reply = { status: number; data?: Record<string, unknown>; error?: { message: string } };
type Run = (...args: unknown[]) => Promise<Record<string, unknown>>;
const OWNER = 'owner';

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-setting-tools-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  const access = standIn<Access>({
    identity: async (headers) => {
      const h = headers as Record<string, string>;
      return {
        accountId: h['x-test-account']!,
        context: 'ctx',
        owner: h['x-test-account'] === 'bk',
      };
    },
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
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown): Promise<Reply> => {
    const response = await fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-account': 'bk' },
      body: JSON.stringify(body),
    });
    return { status: response.status, ...((await response.json()) as object) };
  };
  const bot = runtime.createBot({ name: 'Ada' });
  const chat = await runtime.createChat(bot.id);
  const tools = settingTools<{ name: string; run: Run }>({
    tool: (name, _description, _parameters, run) => ({ name, run: run as Run }),
    Type,
    db: runtime.store.db,
    ordinary: ORDINARY_SETTINGS,
    trust: TRUST_SETTINGS,
    accountOf: () => OWNER,
    ownsBot: (account, botId) => account === OWNER && botId === bot.id,
    botSettings: runtime.botSettings,
    draftSetting: runtime.draftSetting,
    settingCards: runtime.settingCards,
  });
  const origin = (runId: string, source: string, words = 'person') =>
    runtime.store.db
      .prepare('INSERT INTO run_origins(runId,source,inputHash,words) VALUES (?,?,?,?)')
      .run(runId, source, 'hash', words);
  origin('asked', 'owner');
  const call = async (
    name: string,
    args: unknown,
    { runId = 'asked', parentId = null }: { runId?: string | null; parentId?: string | null } = {},
  ) =>
    tools
      .find((tool) => tool.name === name)!
      .run(
        args,
        { taskId: `task-${Math.random()}` },
        {},
        { id: chat.id, parentId },
        { id: bot.id, name: 'Ada' },
        { run: runId ? { id: runId } : null },
      );
  const nerdView = () => runtime.viewSettings.view(OWNER).nerdView;
  return { runtime, post, bot, chat, call, origin, nerdView };
}

test('a person-asked turn changes an ordinary setting and the chat Undo puts it back', async (t) => {
  const h = await harness(t);
  assert.equal(h.nerdView(), false);
  const changed = await h.call('change_setting', { setting: 'technical_details', value: true });
  assert.equal(changed.status, 'changed');
  assert.equal(changed.before, false);
  assert.equal(changed.after, true);
  assert.equal(h.nerdView(), true);

  const audit = h.runtime.preferences.inspect(h.bot.id, h.chat.id).audit;
  const row = audit.find((r) => r.id === changed.auditId)!;
  assert.equal(row.actor, 'bot');
  assert.equal(row.setting, `view:${OWNER}`);

  const undone = await h.post('/api/v1/preferences/undo', {
    botId: h.bot.id,
    chatId: h.chat.id,
    id: changed.auditId,
    expectedRevision: changed.auditId,
  });
  assert.equal(undone.status, 200, undone.error?.message ?? '');
  assert.equal(h.nerdView(), false);
});

test('Undo refuses when the setting changed again outside the audit', async (t) => {
  const h = await harness(t);
  const changed = await h.call('change_setting', { setting: 'technical_details', value: true });
  h.runtime.viewSettings.set(OWNER, { nerdView: false });
  const undone = await h.post('/api/v1/preferences/undo', {
    botId: h.bot.id,
    chatId: h.chat.id,
    id: changed.auditId,
    expectedRevision: changed.auditId,
  });
  assert.notEqual(undone.status, 200);
  assert.match(undone.error!.message, /changed again since/);
  assert.equal(h.nerdView(), false);
});

test('scheduled, delegated, token, other-bot and run-less turns cannot change or propose settings', async (t) => {
  const h = await harness(t);
  h.origin('scheduled', 'reminder');
  h.origin('token', 'owner', 'token');
  h.origin('teammate', 'bot');
  const refusals = [
    { runId: 'scheduled' },
    { runId: 'token' },
    { runId: 'teammate' },
    { runId: null },
    { runId: 'asked', parentId: 'parent-chat' },
  ];
  for (const turn of refusals) {
    await assert.rejects(
      h.call('change_setting', { setting: 'technical_details', value: true }, turn),
      /Only the person can ask you.*Nothing changed/,
    );
    await assert.rejects(
      h.call(
        'propose_setting',
        { setting: 'auto_review', value: { enabled: false }, reason: 'They asked.' },
        turn,
      ),
      /Only the person can ask you.*Nothing changed/,
    );
  }
  assert.equal(h.nerdView(), false);
  assert.equal(h.runtime.settingCards.list(h.chat.id).length, 0);
});

test('a trust-boundary change only raises a card, and nothing applies until the person taps', async (t) => {
  const h = await harness(t);
  const review = () => h.runtime.policy.snapshot().autoReview;
  const before = review();
  const proposed = await h.call('propose_setting', {
    setting: 'auto_review',
    value: { enabled: !before },
    reason: 'You asked me to turn auto-review off for this week.',
  });
  assert.equal(proposed.status, 'needs_input');
  assert.equal(review(), before);
  const [card] = h.runtime.settingCards.list(h.chat.id);
  assert.equal(card!.setting, 'change');
  assert.equal(card!.status, 'pending');
  assert.deepEqual(card!.change!.input, { enabled: !before });
  const [listed] = h.runtime.userRequests.list(h.chat.id, OWNER).requests;
  assert.equal(listed!.kind, 'setting');
  assert.equal(listed!.response, 'decide');
  assert.equal(listed!.title, card!.change!.title);

  await assert.rejects(
    h.call('change_setting', { setting: 'auto_review', value: false }),
    /Unknown setting auto_review/,
  );
  assert.equal(review(), before);

  const tapped = await h.post('/api/v1/policy/auto-review', {
    enabled: !before,
    expectedRevision: h.runtime.policy.snapshot().revision,
  });
  assert.equal(tapped.status, 200, tapped.error?.message ?? '');
  const answered = await h.post(`/api/v1/chats/${h.chat.id}/setting-cards/${card!.id}/answer`, {
    applied: true,
  });
  assert.equal(answered.status, 200, answered.error?.message ?? '');
  assert.equal(answered.data!.status, 'answered');
  assert.equal(review(), !before);

  const timezone = await h.post(`/api/v1/chats/${h.chat.id}/setting-cards/${card!.id}/answer`, {
    timezone: 'Europe/London',
  });
  assert.notEqual(timezone.status, 200);
});

test('a non-owner cannot change a workspace setting through a bot', async (t) => {
  const h = await harness(t);
  await assert.rejects(
    async () =>
      settingTools<{ name: string; run: Run }>({
        tool: (name, _d, _p, run) => ({ name, run: run as Run }),
        Type,
        db: h.runtime.store.db,
        ordinary: ORDINARY_SETTINGS,
        trust: TRUST_SETTINGS,
        accountOf: () => 'account:member',
        ownsBot: () => true,
        botSettings: h.runtime.botSettings,
        draftSetting: h.runtime.draftSetting,
        settingCards: h.runtime.settingCards,
      })
        .find((tool) => tool.name === 'change_setting')!
        .run(
          { setting: 'timezone', value: 'Europe/London' },
          { taskId: 'x' },
          {},
          { id: h.chat.id, parentId: null },
          { id: h.bot.id, name: 'Ada' },
          { run: { id: 'asked' } },
        ),
    /Only the workspace owner can change workspace timezone/,
  );
});

test('app_status lists each ordinary setting with its current value, and members see only their own', async (t) => {
  const h = await harness(t);
  const owner = h.runtime.botSettings.list({ account: OWNER, botId: h.bot.id });
  const names = owner.map((entry) => entry.setting);
  assert.ok(names.includes('timezone') && names.includes('fallback_models'));
  assert.ok(names.every((name) => ORDINARY_SETTINGS.includes(name)));
  assert.equal(owner.find((entry) => entry.setting === 'technical_details')!.value, false);
  const member = h.runtime.botSettings.list({ account: 'account:member', botId: h.bot.id });
  assert.ok(!member.some((entry) => entry.scope === 'workspace'));
});

test('propose_setting drafts inline Apple Health and open_settings cards and rejects invalid inputs', async (t) => {
  const h = await harness(t);
  const healthCard = await h.call('propose_setting', {
    setting: 'apple_health',
    value: { enabled: true, fitnessFocus: 'endurance' },
    reason: 'Connect Apple Health so I can check your sleep.',
  });
  assert.equal(healthCard.status, 'needs_input');
  assert.equal(healthCard.title, 'Connect Apple Health');

  const openCard = await h.call('propose_setting', {
    setting: 'open_settings',
    value: { section: 'home-assistant', title: 'Connect Home Assistant' },
    reason: 'Connect Home Assistant so I can read your sensors.',
  });
  assert.equal(openCard.status, 'needs_input');
  assert.equal(openCard.title, 'Connect Home Assistant');

  const cards = h.runtime.settingCards.list(h.chat.id);
  const ah = cards.find((c) => c.change?.setting === 'apple_health');
  assert.ok(ah);
  assert.deepEqual(ah!.change!.input, { enabled: true, fitnessFocus: 'endurance' });

  const open = cards.find((c) => c.change?.setting === 'open_settings');
  assert.ok(open);
  assert.deepEqual(open!.change!.input, {
    section: 'home-assistant',
    actionLabel: 'Open Home Assistant',
  });

  await assert.rejects(
    h.call('propose_setting', {
      setting: 'apple_health',
      value: { enabled: true, fitnessFocus: 'invalid' },
      reason: 'Invalid focus.',
    }),
    /Fitness focus is one of/,
  );
  await assert.rejects(
    h.call('propose_setting', {
      setting: 'open_settings',
      value: { section: 'unknown-place' },
      reason: 'Invalid section.',
    }),
    /Section must be one of/,
  );

  const query = h.runtime.appleHealth.query(OWNER, { action: 'sleep' });
  assert.equal(query.connected, false);
  assert.deepEqual(query.actionRequired, {
    tool: 'propose_setting',
    setting: 'apple_health',
    value: { enabled: true },
  });
  assert.match(String(query.message), /propose_setting/);
});
