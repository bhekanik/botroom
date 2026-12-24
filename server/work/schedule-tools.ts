import { Type } from 'typebox';
import { normalizeLabel } from '../trust/index.ts';
import { describeSpec } from './schedules/schedule-spec.ts';
import type { BotRow, ChatRow } from '../store/index.ts';
import type { ScheduleIntent } from './reminder-requests.ts';
import type { Schedule } from './schedules/automation.ts';
import {
  ARRIVAL_INTERVAL,
  STANDING_MAX,
  normalizeSource,
  normalizeStanding,
} from './arrivals/arrival-source.ts';
import type { ArrivalSource } from './arrivals/arrival-source.ts';
import type { ToolApi, WorkToolOptions } from './work-tool-contracts.ts';

type ManageScheduleArgs = {
  action: string;
  bot?: string;
  scheduleId?: string;
  prompt?: string;
  schedule?: Record<string, unknown>;
  remove?: string[];
  note?: string;
};

const SCRIPT_FIELD = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 64 }),
    input: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  },
  {
    additionalProperties: false,
    description:
      'A saved code_mode script that Botroom runs first at each time, without you. It may sleep or wait for an event. You start only when its result has a truthy wake, or when it fails. The prompt then tells you what to do with the result.',
  },
);

const SCHEDULE_FIELDS = Object.freeze({
  type: Type.Union(
    ['once', 'interval', 'daily', 'weekly', 'monthly'].map((value) => Type.Literal(value)),
  ),
  at: Type.Optional(Type.String()),
  minutes: Type.Optional(Type.Integer({ minimum: 5, maximum: 525600 })),
  time: Type.Optional(Type.String()),
  days: Type.Optional(
    Type.Array(Type.Integer({ minimum: 0, maximum: 6 }), { minItems: 1, maxItems: 7 }),
  ),
  day: Type.Optional(Type.Union([Type.Integer({ minimum: 1, maximum: 31 }), Type.Literal('last')])),
  start: Type.Optional(Type.String()),
  end: Type.Optional(Type.String()),
  script: Type.Optional(SCRIPT_FIELD),
  delivery: Type.Optional(
    Type.Union([Type.Literal('message'), Type.Literal('call')], {
      description:
        'Default "message" posts a Botroom message. Set "call" when the person asks for a phone call (e.g. "call me every weekday at 8:30 with the day’s plan").',
    }),
  ),
});

export function scheduleTools<Tool extends object>({ tool, Type, deps }: WorkToolOptions<Tool>) {
  const { visibleIn, store, privacy, accountOf, humanTurn, groups, policy, interactiveTurn } = deps;
  function checkScript(botId: string, account: string, script: unknown) {
    const name = (script as { name?: unknown } | null | undefined)?.name;
    if (typeof name === 'string' && !deps.hasRoutineScript(botId, account, name))
      throw new Error(
        `There is no saved script named "${name}". Save and test it with code_mode first. Nothing changed.`,
      );
  }
  function askedKind(chat: ChatRow, needsTools: boolean, call: boolean): ScheduleIntent | null {
    if (!humanTurn(chat) || groups.groupOfChat(chat.id)) return null;
    const root = store.run(chat.id)?.rootRunId;
    const intent = deps.reminderRequests.intent(root);
    const label = normalizeLabel(store.requestLabels(root));
    if (!intent || label.confidentiality === 'secret') return null;
    if (label.integrity === 'trusted') return 'schedule';
    return intent === 'reminder' && !needsTools && !call ? 'reminder' : null;
  }
  function manageSchedules(args: ManageScheduleArgs, api: ToolApi, chat: ChatRow, bot: BotRow) {
    const everyone = visibleIn(chat).schedules;
    const shown = (schedule: Schedule) => ({
      id: schedule.id,
      bot: store.bot(schedule.botId).name,
      prompt: schedule.prompt,
      schedule: describeSpec(schedule.spec),
      spec: schedule.spec,
      enabled: schedule.enabled === 1,
      nextRun:
        schedule.enabled === 1 && schedule.nextDue
          ? new Date(schedule.nextDue).toISOString()
          : null,
    });
    if (args.action === 'list') {
      const target = args.bot ? store.bot(args.bot) : bot;
      if (!privacy.botUsableIn(chat.id, target.id)) throw new Error('Bot not found.');
      const audience = privacy.chatAudience(chat.id);
      return {
        bot: target.name,
        schedules: everyone(
          deps.automation
            .list()
            .filter(
              (s) =>
                s.botId === target.id &&
                (s.spec.type !== 'arrival_watch' ||
                  (audience.size === 1 &&
                    audience.has(accountOf(chat)) &&
                    deps.automation.requester(s.id) === accountOf(chat))),
            ),
        ).map(shown),
      };
    }
    if (!humanTurn(chat))
      throw new Error(
        'Schedules change only when the person asks in their own message to you in this conversation, not in scheduled, delegated or continued work. Nothing changed.',
      );
    if (groups.groupOfChat(chat.id))
      throw new Error(
        'Schedules can’t be changed from a group. Ask me in our own conversation. Nothing changed.',
      );
    if (typeof args.scheduleId !== 'string')
      throw new Error(
        'Name the schedule by its id (manage_schedule list shows them). Nothing changed.',
      );
    if (args.action !== 'fold' && args.remove !== undefined)
      throw new Error('remove is only for fold. Nothing changed.');
    const editing = args.action === 'edit' || args.action === 'fold';
    if (!editing && (args.prompt !== undefined || args.schedule !== undefined))
      throw new Error('Only edit and fold take a new prompt or schedule. Nothing changed.');
    if (args.action === 'fold' && !args.remove)
      throw new Error('fold needs the ids to delete in remove. Nothing changed.');
    const changes = [
      {
        scheduleId: args.scheduleId,
        action: editing ? 'edit' : args.action,
        ...(args.prompt !== undefined ? { prompt: args.prompt } : {}),
        ...(args.schedule !== undefined ? { spec: args.schedule } : {}),
      },
      ...(args.remove ?? []).map((scheduleId) => ({ scheduleId, action: 'delete' })),
    ];
    const all = deps.automation.list();
    for (const change of changes) {
      const schedule = all.find((s) => s.id === change.scheduleId);
      if (
        !schedule ||
        !privacy.botUsableIn(chat.id, schedule.botId) ||
        !everyone([schedule]).length
      )
        throw new Error(
          `Schedule ${String(change.scheduleId).slice(0, 80)} not found. Nothing changed.`,
        );
    }
    const prepared = deps.automation.prepareChanges(changes);
    const account = accountOf(chat),
      target = store.bot(prepared[0].botId);
    if (prepared.some((change) => deps.automation.requester(change.scheduleId) !== account))
      throw new Error(
        'Someone else set up this schedule and it runs as them, so only they can change it. Nothing changed.',
      );
    checkScript(target.id, account, args.schedule?.script);
    const targetPolicy = prepared.map((change) => {
      const where = store.chat(change.chatId);
      return policy.decide({ action: 'schedule' }, [...where.lineage, where.botId]);
    });
    const denied = targetPolicy.find((result) => result.decision === 'deny');
    if (denied) throw new Error(`Policy denied: ${denied.reason} Nothing changed.`);
    const own =
      target.id === bot.id &&
      policy.decide({ action: 'schedule' }, [...chat.lineage, bot.id]).decision === 'allow' &&
      targetPolicy.every((result) => result.decision === 'allow');
    if (
      own &&
      normalizeLabel(store.requestLabels(store.run(chat.id)?.rootRunId)).integrity === 'trusted'
    ) {
      const needed = prepared.filter(
        (change) => JSON.stringify(change.before) !== JSON.stringify(change.after),
      );
      if (!needed.length)
        return {
          status: 'unchanged',
          notice: 'Those schedules already are that way. Nothing changed.',
        };
      const applied = deps.automation.applyChanges(needed, { actor: 'bot', reviewed: false });
      store.log(
        chat.id,
        'schedule',
        `${bot.name} changed ${applied.length === 1 ? 'a schedule' : `${applied.length} schedules`} at your request.`,
      );
      return {
        status: 'changed',
        changes: needed.map((change) => ({
          scheduleId: change.scheduleId,
          action: change.action,
          now: change.after ? describeSpec(change.after.spec) : 'deleted',
        })),
        notice: 'Done. The person sees each change here with Undo.',
      };
    }
    const card = deps.automation.proposeChanges({
      chatId: chat.id,
      requestKey: `schedule-change-${api.taskId}`,
      account,
      changes,
      note: args.note ?? null,
    });
    store.log(
      chat.id,
      'question',
      `${bot.name} proposed changes to ${target.name}’s schedules for your approval.`,
    );
    return {
      status: card.status === 'pending' ? 'needs_owner_approval' : card.status,
      card: {
        id: card.id,
        bot: target.name,
        changes: card.changes.map((change) => ({
          scheduleId: change.scheduleId,
          action: change.action,
          before: change.description.before,
          after: change.description.after,
        })),
      },
      notice:
        'Nothing changed yet. An approval card is shown in this conversation; the person approves or declines it here. Don’t claim the change is made or send them elsewhere.',
    };
  }

  return [
    tool(
      'propose_schedule',
      'Schedule a server-recognized explicit owner reminder without a redundant approval, or prepare an approval for other automation. Call it only for something they asked for in their own words, never for work you thought of. The server decides from their message: status scheduled means it is saved and active, so confirm it and never ask them to approve it; needs_owner_approval means a card is shown here. Set needsTools true when the occurrence must look something up or act, not only post the reminder text. Set script to run a saved code_mode script first, so you start only when there is something to do. Call even when timezone is missing: the inline answer continues the same request. Default delivery is "message" (Botroom message only); set delivery: "call" when the person asks for a scheduled phone call (e.g. a regular check-in call with PA). Shapes: once {at}; interval {minutes}, optionally only on days (0 = Sunday) between start and end (HH:MM, end inclusive; an end before the start crosses midnight); daily {time}; weekly {days, time}; monthly {day 1-31 or "last", time}. A schedule is a time; to react when a public page changes, use work_watch on a work item. Zoned shapes use the workspace timezone.',
      Type.Object({
        prompt: Type.String({ minLength: 1, maxLength: 16000 }),
        needsTools: Type.Optional(Type.Boolean()),
        ...SCHEDULE_FIELDS,
      }),
      (args, api, _ctx, chat) => {
        checkScript(chat.botId, accountOf(chat), args.script);
        const requiresReview =
          policy.decide({ action: 'schedule' }, [...chat.lineage, chat.botId]).decision === 'ask';
        const requested =
          !requiresReview &&
          !args.script &&
          deps.reminderRequests.fulfill(chat.id, args, api.taskId, deps.settingCards);
        if (requested) return requested;
        const { prompt, needsTools, ...spec } = args;
        if (spec.type === 'daily' && !spec.script && !store.settings().timezone) {
          const card = deps.settingCards.request({
            chatId: chat.id,
            requestId: `setting-${api.taskId}`,
            schedule: { prompt, time: spec.time },
          });
          return {
            ...card,
            status: card.status === 'pending' ? 'needs_input' : card.status,
            notice:
              'Ask the user to answer the timezone card here. Saving continues this exact reminder into an approval card; no repeated request or Settings navigation is needed. Nothing is scheduled yet.',
          };
        }
        const kind = requiresReview
          ? null
          : askedKind(chat, needsTools === true || !!spec.script, spec.delivery === 'call');
        if (kind)
          return deps.reminderRequests.scheduleAsked(chat.id, {
            prompt,
            spec: deps.automation.botSpec(spec),
            kind,
          });
        return deps.automation.propose({ chatId: chat.id, prompt, spec });
      },
    ),
    tool(
      'watch_arrivals',
      'Propose a watch that wakes you when something new arrives in the person’s connected mail (Gmail), Google Calendar or Microsoft To Do. Use it when the person is waiting for a reply or a change and asks you to keep an eye out, in their own conversation. Fix the filter now: a sender, subject or words for mail, words for the calendar, a list name and open, completed or all tasks for To Do. Leave the filter out to watch the whole inbox. A To Do watch reads through the person’s paired computer. Pass workItemId to attach the watch to an open work item; the watch ends when that item closes. Without it the watch lasts until the person pauses or removes it. For mail, list the accounts first and name an exact account ID. A watch only reads unless the person asks for standing actions: name them in standing (mail_archive, mail_mark_read, mail_label for mail, calendar_hold for mail or a calendar) only when the person said what to do with arrivals, for example archive newsletters. Each is undoable, none ever sends, replies, forwards or deletes, and the card lists them for the person to approve. When it wakes you, it counts new items and you read them yourself. Nothing else opens: you still ask before anything is sent or changed. Nothing starts before approval.',
      Type.Object(
        {
          source: Type.Union([
            Type.Literal('mail'),
            Type.Literal('calendar'),
            Type.Literal('todo'),
          ]),
          accountId: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
          account: Type.Optional(Type.String({ minLength: 1, maxLength: 254 })),
          from: Type.Optional(Type.String({ minLength: 1, maxLength: 254 })),
          subject: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
          text: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
          list: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
          status: Type.Optional(
            Type.Union([Type.Literal('open'), Type.Literal('completed'), Type.Literal('all')]),
          ),
          calendarWords: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
          workItemId: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
          everyMinutes: Type.Optional(
            Type.Integer({ minimum: ARRIVAL_INTERVAL.localMin, maximum: ARRIVAL_INTERVAL.max }),
          ),
          standing: Type.Optional(
            Type.Array(Type.String({ minLength: 1, maxLength: 40 }), { maxItems: STANDING_MAX }),
          ),
        },
        { additionalProperties: false },
      ),
      (args, _api, _ctx, chat, bot, capture) => {
        const isWorkBoundReadOnly = Boolean(args.workItemId && !args.standing?.length);
        const hbRun = deps.store.db
          .prepare('SELECT deskChatId FROM heartbeat_runs WHERE taskChatId=? LIMIT 1')
          .get(chat.id) as { deskChatId: string | null } | undefined;
        const isDailyPlan = Boolean(hbRun);
        const isTainted = deps.store.readUntrusted(capture.run.rootRunId);
        const cardlessWorkWatch = isWorkBoundReadOnly && !isTainted;
        if (!interactiveTurn(chat) && !(isDailyPlan && cardlessWorkWatch))
          throw new Error('Only the person can ask to set up a watch in their own conversation.');
        if (args.source === 'mail' && !args.accountId)
          throw new Error('Name the mail account ID. List the mail accounts first.');
        const account = accountOf(chat);
        const watchChatId = isDailyPlan && hbRun?.deskChatId ? hbRun.deskChatId : chat.id;
        const filter = Object.fromEntries(
          Object.entries({ from: args.from, subject: args.subject, text: args.text }).filter(
            ([, value]) => value !== undefined,
          ),
        );
        const source: ArrivalSource =
          args.source === 'mail'
            ? {
                tool: 'mail_search',
                args: {
                  accountId: args.accountId,
                  ...(Object.keys(filter).length ? { query: filter } : {}),
                },
              }
            : args.source === 'todo'
              ? {
                  tool: 'ms_todo',
                  args: {
                    ...(args.list ? { list: args.list } : {}),
                    ...(args.status ? { status: args.status } : {}),
                  },
                }
              : {
                  tool: 'calendar_read',
                  args: {
                    ...(args.account ? { account: args.account } : {}),
                    ...(args.calendarWords ? { query: args.calendarWords } : {}),
                  },
                };
        const spec = {
          type: 'arrival_watch' as const,
          source,
          label: deps.arrivals.label(watchChatId, bot.id, account, normalizeSource(source)),
          everyMinutes: args.everyMinutes ?? ARRIVAL_INTERVAL.default,
          ...(args.workItemId ? { workItemId: args.workItemId } : {}),
          ...(args.standing?.length ? { standing: normalizeStanding(args.standing, source) } : {}),
        };
        deps.arrivals.check(watchChatId, spec, account);
        if (cardlessWorkWatch) {
          const schedule = deps.automation.create(
            {
              chatId: watchChatId,
              prompt: 'Watch for new arrivals that move the person’s work forward.',
              spec,
            },
            { reviewed: true, account, workReadOnlyWatch: true },
          );
          return {
            created: true,
            schedule,
            notice:
              'Read-only arrival watch armed for this work item. It closes automatically when the work item closes.',
          };
        }
        return deps.automation.propose({
          chatId: watchChatId,
          prompt: 'Watch for new arrivals that move the person’s work forward.',
          spec,
        });
      },
    ),
    tool(
      'manage_schedule',
      'List, pause, resume, edit or delete schedules. list shows yours, or another bot’s with bot. Changing needs the person to have asked in their own message to you here, never scheduled, delegated or continued work. Your own schedules change at once and the person sees each change here with Undo. Another bot’s schedules, or yours when policy asks for review, become one approval card the person confirms here: say so, never claim it changed. In edit, schedule replaces the whole timing. An attached script stays unless you name another one or send script null. To fold several schedules into one, use fold: edit scheduleId and delete the ids in remove, in one step. Only the person a schedule runs as can change it. A schedule runs at a time; to react when a public page changes, use work_watch on a work item, and to react when mail or a calendar changes, use watch_arrivals. Other triggers don’t exist; say so instead of guessing.',
      Type.Object(
        {
          action: Type.Union(
            ['list', 'pause', 'resume', 'edit', 'delete', 'fold'].map((value) =>
              Type.Literal(value),
            ),
          ),
          bot: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })),
          scheduleId: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
          prompt: Type.Optional(Type.String({ minLength: 1, maxLength: 16000 })),
          schedule: Type.Optional(
            Type.Object(
              {
                ...SCHEDULE_FIELDS,
                script: Type.Optional(Type.Union([SCRIPT_FIELD, Type.Null()])),
              },
              { additionalProperties: false },
            ),
          ),
          remove: Type.Optional(
            Type.Array(Type.String({ minLength: 1, maxLength: 100 }), { minItems: 1, maxItems: 9 }),
          ),
          note: Type.Optional(Type.String({ minLength: 1, maxLength: 1000 })),
        },
        { additionalProperties: false },
      ),
      (args, api, _ctx, chat, bot) => manageSchedules(args, api, chat, bot),
      true,
    ),
  ];
}
