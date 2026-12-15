import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { FixtureComposio } from './app-connections-fixture.ts';
import { fake } from './fake.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { AppBroker } from '../../server/connectors/managed/composio.ts';
import type { Runtime } from '../../server/runtime/compose.ts';

export type Message = { id: string; subject: string; from: string };
export type Mood = 'tell' | 'quiet';

export type Script = {
  value: Mood;
  watch?: Record<string, unknown>;
  tools?: { name: string; arguments: JsonObject }[];
  human?: { name: string; arguments: JsonObject };
};

export function scriptedModel(calls: string[], mood: Script) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    const text = JSON.stringify(context.messages ?? '');
    const arrival = text.includes('Internal arrival wake');
    const called = (context.messages ?? []).some(
      (message) => message.role === 'toolResult' && message.toolName === 'run_outcome',
    );
    if (arrival && !called) calls.push(text);
    const used = (context.messages ?? []).filter(
      (message) =>
        message.role === 'toolResult' &&
        message.toolName !== 'run_outcome' &&
        message.toolName !== 'watch_arrivals',
    ).length;
    const asked =
      !!mood.human &&
      !arrival &&
      text.includes('Run the scripted tool') &&
      !(context.messages ?? []).some(
        (message) => message.role === 'toolResult' && message.toolName === mood.human?.name,
      );
    const scripted = asked ? mood.human : arrival && !called ? mood.tools?.[used] : undefined;
    const proposing =
      !!mood.watch &&
      text.includes('Keep an eye on my mail') &&
      !(context.messages ?? []).some(
        (message) => message.role === 'toolResult' && message.toolName === 'watch_arrivals',
      );
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: scripted
        ? [
            {
              type: 'toolCall',
              id: randomUUID(),
              name: scripted.name,
              arguments: scripted.arguments,
            },
          ]
        : proposing
          ? [
              {
                type: 'toolCall',
                id: randomUUID(),
                name: 'watch_arrivals',
                arguments: (mood.watch ?? {}) as JsonObject,
              },
            ]
          : arrival && !called
            ? [
                {
                  type: 'toolCall',
                  id: randomUUID(),
                  name: 'run_outcome',
                  arguments: {
                    outcome: 'wait',
                    reason: 'Read the new mail.',
                    waitingOn: 'The next arrival',
                  },
                },
              ]
            : [
                {
                  type: 'text',
                  text: arrival
                    ? mood.value === 'quiet'
                      ? 'SILENT_OK'
                      : 'The council decided your application.'
                    : 'Noted.',
                },
              ],
      stopReason: scripted || proposing || (arrival && !called) ? 'toolUse' : 'stop',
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
  return models;
}

export async function household(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'arrival-'));
  const broker = new FixtureComposio();
  broker.googleScopes +=
    ' https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events.owned https://www.googleapis.com/auth/gmail.modify';
  const calls: string[] = [];
  const mood: Script = { value: 'tell' };
  const mailbox: Message[] = [];
  const events: { id: string; updated: string; start: string }[] = [];
  const execute = broker.execute.bind(broker) as AppBroker['execute'];
  (broker as AppBroker).execute = async (slug, remote, userId, args, signal) => {
    const result = await execute(slug, remote, userId, args, signal);
    if (/_FETCH_EMAILS$/.test(slug))
      return {
        messages: mailbox.map(({ id, subject, from }) => ({
          messageId: id,
          subject,
          sender: from,
          messageTimestamp: '2030-01-01T10:00:00Z',
        })),
      };
    if (/_LIST_LABELS$/.test(slug))
      return {
        labels: [
          { id: 'INBOX', name: 'INBOX', type: 'system' },
          { id: 'Label_7', name: 'Newsletters', type: 'user' },
        ],
      };
    if (/_CREATE_EVENT$/.test(slug)) return { response_data: { id: 'hold-1' } };
    if (/EVENTS_LIST$/.test(slug))
      return {
        items: events.map(({ id, updated, start }) => ({
          id,
          updated,
          start: { dateTime: start },
        })),
      };
    return result;
  };
  const clock = { now: Date.now() };
  const runtime = await createRuntime(dir, {
    models: scriptedModel(calls, mood),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    clock: () => clock.now,
    keySecret: 'fixture-arrival-key',
    appConnections: { broker },
    watches: { intervalMs: 3600_000 },
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'PA', instructions: 'Personal assistant.' }, 'owner');
  const desk = await runtime.desks.ensure(bot.id, 'owner');
  await runtime.appConnections.change('owner', {
    action: 'connect',
    app: 'googlesuper',
    services: ['gmail', 'calendar'],
  });
  await runtime.appConnections.change('owner', { action: 'check' });
  const [account] = runtime.mail.accounts(
    'owner',
    fake<Parameters<Runtime['mail']['accounts']>[1]>({ chatId: desk.id, botIds: [bot.id] }),
  ).accounts;
  const openItem = () => {
    const seed = runtime.store.beginRun(desk.id, `seed-${randomUUID()}`, null)!;
    const { item } = runtime.workItems.open(
      desk.id,
      'owner',
      {
        title: 'Wait for the council reply',
        doneWhen: 'The council has answered',
        nextAction: 'Wait for the reply',
        authority: 'read',
      },
      { chatId: desk.id, account: 'owner', runId: seed.id, stopEpoch: 0, taskId: seed.id },
    );
    runtime.store.finishRun(seed.id, 'completed');
    return item;
  };
  const approve = (spec: Record<string, unknown>) => {
    const proposal = runtime.automation.propose({
      chatId: desk.id,
      prompt: 'Watch for new arrivals.',
      spec,
    });
    return runtime.automation.decide(proposal.id, true, 'owner').schedule!;
  };
  const mailSpec = (extra: Record<string, unknown> = {}, query?: Record<string, string>) => ({
    type: 'arrival_watch',
    source: {
      tool: 'mail_search',
      args: { accountId: account!.accountId, ...(query ? { query } : {}) },
    },
    label: account!.email,
    everyMinutes: 5,
    ...extra,
  });
  const tick = async (minutes = 5) => {
    clock.now += minutes * 60_000;
    await runtime.wake.tick();
  };
  const source = (id: string) =>
    runtime.store.db.prepare('SELECT * FROM watch_sources WHERE watchId=?').get(id) as
      | Record<string, unknown>
      | undefined;
  return {
    runtime,
    broker,
    calls,
    mood,
    mailbox,
    events,
    desk,
    bot,
    account: account!,
    openItem,
    approve,
    mailSpec,
    tick,
    source,
    clock,
  };
}
