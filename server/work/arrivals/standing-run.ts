import { z } from 'zod';
import { GmailId, writeTool } from '../../connectors/index.ts';
import { standingOf } from '../../policy/index.ts';
import type { AppConnections, Mail } from '../../connectors/index.ts';
import type { StandingActions, StandingGrants, StandingRecord } from './standing-actions.ts';

const MODIFY = 'GMAIL_ADD_LABEL_TO_EMAIL';
const LIST_LABELS = 'GMAIL_LIST_LABELS';
const CREATE_EVENT = 'GOOGLECALENDAR_CREATE_EVENT';
const DELETE_EVENT = 'GOOGLECALENDAR_DELETE_EVENT';
const HOLD_LONGEST_MS = 86_400_000 * 2;

const MailTarget = z.strictObject({
  accountId: z.string().min(1).max(100),
  messageRef: z.string().min(1).max(2048),
});
const LabelTarget = MailTarget.extend({ label: z.string().trim().min(1).max(100) });
const HoldInput = z
  .strictObject({
    title: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), 'Use one line of plain text.'),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    account: z.string().trim().min(1).max(254).optional(),
  })
  .refine(
    (value) =>
      Date.parse(value.start) < Date.parse(value.end) &&
      Date.parse(value.end) - Date.parse(value.start) <= HOLD_LONGEST_MS,
    'A hold starts before it ends and lasts at most two days.',
  );

export type StandingContext = {
  chatId: string;
  botId: string;
  account: string;
  runId: string | null;
  signal?: AbortSignal;
  active: () => boolean;
};
type Undo = { slug: string; args: Record<string, unknown> };
type Done = {
  targetRef: string;
  words: string;
  connectionId: string;
  undo: Undo;
  result: Record<string, unknown>;
};
type StandingDeps = {
  apps: Pick<AppConnections, 'execute' | 'accounts'>;
  mail: Pick<Mail, 'resolveReference'>;
  actions: StandingActions;
  grants: StandingGrants;
};

const refuse = (message: string): never => {
  throw new Error(message);
};
const findText = (value: unknown, keys: readonly string[], depth = 4): string | null => {
  if (!value || typeof value !== 'object' || depth < 0) return null;
  for (const key of keys) {
    const found = (value as Record<string, unknown>)[key];
    if (typeof found === 'string' && found) return found;
  }
  for (const inner of Object.values(value)) {
    const found = findText(inner, keys, depth - 1);
    if (found) return found;
  }
  return null;
};
const findList = (value: unknown, key: string, depth = 4): unknown[] | null => {
  if (!value || typeof value !== 'object' || depth < 0) return null;
  const found = (value as Record<string, unknown>)[key];
  if (Array.isArray(found)) return found;
  for (const inner of Object.values(value)) {
    const nested = findList(inner, key, depth - 1);
    if (nested) return nested;
  }
  return null;
};

export function createStandingRun({ apps, mail, actions, grants }: StandingDeps) {
  const contextOf = (ctx: StandingContext) => ({
    botIds: [ctx.botId],
    chatId: ctx.chatId,
    active: ctx.active,
    signal: ctx.signal,
  });

  function mailTarget(name: string, input: z.infer<typeof MailTarget>, ctx: StandingContext) {
    const grant = grants.forChat(ctx.chatId);
    if (!grant?.mailboxId || input.accountId !== grant.mailboxId)
      refuse('This watch can change only the mailbox it watches.');
    const ref = mail.resolveReference(ctx.account, input.accountId, input.messageRef);
    if (ref.source !== 'current')
      refuse('This message came from indexed mail. Only current Gmail mail can be changed here.');
    if (!GmailId.safeParse(ref.nativeId).success) refuse('This mail reference is not usable.');
    const allowed = apps
      .accounts(ctx.account, 'gmail', contextOf(ctx), MODIFY)
      .some((row) => row.connectionId === ref.binding && row.state === 'ready');
    if (!allowed)
      refuse(
        'This Gmail sign-in does not allow organising mail. Ask the person to reconnect Gmail in Settings and choose Gmail again.',
      );
    return { ref, grant };
  }

  async function changeLabels(
    name: string,
    input: z.infer<typeof MailTarget>,
    ctx: StandingContext,
    change: { add?: string[]; remove?: string[] },
    reverse: { add?: string[]; remove?: string[] },
    words: string,
  ): Promise<Done> {
    const { ref } = mailTarget(name, input, ctx);
    const call = (labels: { add?: string[]; remove?: string[] }) => ({
      user_id: 'me',
      message_id: ref.nativeId,
      add_label_ids: labels.add ?? [],
      remove_label_ids: labels.remove ?? [],
    });
    await apps.execute(ctx.account, ref.binding, MODIFY, call(change), contextOf(ctx));
    return {
      targetRef: ref.nativeId,
      words: `${words} in ${ref.email}`,
      connectionId: ref.binding,
      undo: { slug: MODIFY, args: call(reverse) },
      result: { status: 'done', account: ref.email },
    };
  }

  async function labelMail(input: z.infer<typeof LabelTarget>, ctx: StandingContext) {
    const { ref } = mailTarget('mail_label', input, ctx);
    const context = contextOf(ctx);
    const listed = findList(
      await apps.execute(ctx.account, ref.binding, LIST_LABELS, { user_id: 'me' }, context),
      'labels',
    );
    const wanted = input.label.toLowerCase();
    const label = (listed ?? []).find(
      (row): row is { id: string; name: string; type?: string } =>
        !!row &&
        typeof row === 'object' &&
        typeof (row as { id?: unknown }).id === 'string' &&
        typeof (row as { name?: unknown }).name === 'string' &&
        (row as { name: string }).name.toLowerCase() === wanted &&
        (row as { type?: unknown }).type !== 'system',
    );
    if (!label)
      refuse(
        `${input.label.slice(0, 60)} is not one of the person's labels. A standing action can use only a label that already exists.`,
      );
    return changeLabels(
      'mail_label',
      input,
      ctx,
      { add: [label!.id] },
      { remove: [label!.id] },
      `Labelled a message ${label!.name.slice(0, 60)}`,
    );
  }

  async function addHold(input: z.infer<typeof HoldInput>, ctx: StandingContext): Promise<Done> {
    const context = contextOf(ctx);
    const rows = apps
      .accounts(ctx.account, 'googlecalendar', context, CREATE_EVENT)
      .filter((row) => row.state === 'ready');
    const wanted = input.account?.toLowerCase();
    const chosen = wanted
      ? rows.filter(
          (row) => row.identity?.toLowerCase() === wanted || row.label.toLowerCase() === wanted,
        )
      : rows;
    if (chosen.length !== 1)
      refuse(
        chosen.length
          ? 'More than one Google Calendar is connected. Name the account.'
          : 'No connected Google Calendar allows this. Ask the person to check Settings.',
      );
    const row = chosen[0]!;
    const change = { title: input.title, start: input.start, end: input.end };
    const created = await apps.execute(
      ctx.account,
      row.connectionId,
      CREATE_EVENT,
      writeTool('google_calendar_create_event')!.args(change, row.identity),
      context,
    );
    const eventId = findText(created, ['id', 'event_id']);
    if (!eventId)
      refuse(
        'The calendar did not say which hold it made, so it cannot be undone from here. Tell the person to check their calendar.',
      );
    return {
      targetRef: eventId!,
      words: `Added a hold “${input.title}” to ${row.label}`,
      connectionId: row.connectionId,
      undo: {
        slug: DELETE_EVENT,
        args: { calendar_id: 'primary', event_id: eventId, send_updates: 'none' },
      },
      result: { status: 'done', account: row.label, hold: input.title },
    };
  }

  async function perform(name: string, args: unknown, ctx: StandingContext): Promise<Done> {
    if (name === 'mail_archive' || name === 'mail_mark_read') {
      const input = MailTarget.safeParse(args);
      if (!input.success) return refuse(input.error.issues.map((issue) => issue.message).join(' '));
      return name === 'mail_archive'
        ? changeLabels(
            name,
            input.data,
            ctx,
            { remove: ['INBOX'] },
            { add: ['INBOX'] },
            'Archived a message',
          )
        : changeLabels(
            name,
            input.data,
            ctx,
            { remove: ['UNREAD'] },
            { add: ['UNREAD'] },
            'Marked a message read',
          );
    }
    if (name === 'mail_label') {
      const input = LabelTarget.safeParse(args);
      if (!input.success) return refuse(input.error.issues.map((issue) => issue.message).join(' '));
      return labelMail(input.data, ctx);
    }
    const input = HoldInput.safeParse(args);
    if (!input.success) return refuse(input.error.issues.map((issue) => issue.message).join(' '));
    return addHold(input.data, ctx);
  }
  async function run(name: string, args: unknown, ctx: StandingContext) {
    const grant = grants.forChat(ctx.chatId);
    if (!standingOf(name) || !grant || !grant.tools.includes(name))
      return refuse(
        'The person did not approve this action for the watch that started this run. Nothing was done.',
      );
    if (grant.account !== ctx.account || grant.botId !== ctx.botId)
      return refuse('This watch belongs to another account. Nothing was done.');
    if (actions.inWake(grant.watchId, grant.wakeKey) >= actions.limits.perWake)
      return {
        status: 'limit',
        message: `${actions.limits.perWake} standing actions are done for this wake. Leave the rest, and say how many were left.`,
      };
    if (!ctx.active()) refuse('This run stopped. Nothing was done.');
    const done = await perform(name, args, ctx);
    actions.record({
      watchId: grant.watchId,
      wakeKey: grant.wakeKey,
      runId: ctx.runId,
      botId: ctx.botId,
      chatId: ctx.chatId,
      account: ctx.account,
      tool: name,
      targetRef: done.targetRef,
      words: done.words,
      connectionId: done.connectionId,
      undoJson: JSON.stringify(done.undo),
    });
    return {
      ...done.result,
      done: actions.inWake(grant.watchId, grant.wakeKey),
      of: actions.limits.perWake,
      notice: 'The person can undo this from Settings. Say what you did in your one line.',
    };
  }

  async function undo(account: string, id: string): Promise<StandingRecord> {
    const claimed = actions.claimUndo(id, account);
    if (!claimed)
      return refuse('This action cannot be undone: it is done already, too old or not yours.');
    const step = JSON.parse(claimed.undoJson) as Undo;
    try {
      await apps.execute(account, claimed.connectionId, step.slug, step.args, {
        botIds: [claimed.botId],
        chatId: claimed.chatId,
      });
    } catch (error) {
      actions.releaseUndo(id);
      throw error;
    }
    return actions.get(id)!;
  }

  return { run, undo };
}

export type StandingRun = ReturnType<typeof createStandingRun>;
