import type { StandingContext } from './standing-run.ts';
import type { WorkToolOptions } from '../work-tool-contracts.ts';

const ONLY_IN_ARRIVAL =
  'Only an arrival run can use this, and only when the person approved it for the watch that woke you. Anywhere else it does nothing. It never sends, replies, forwards or deletes. Each use is recorded and the person can undo it.';
const MAIL_FIELDS = (Type: WorkToolOptions<object>['Type']) => ({
  accountId: Type.String({ minLength: 1, maxLength: 100 }),
  messageRef: Type.String({ minLength: 1, maxLength: 2048 }),
});

export function standingTools<Tool extends object>({ tool, Type, deps }: WorkToolOptions<Tool>) {
  const { standing, accountOf } = deps;
  const handler =
    (name: string) =>
    (
      args: unknown,
      _api: unknown,
      context: { abortSignal?: AbortSignal },
      chat: { id: string },
      bot: { id: string },
      capture: { run: { id: string } },
    ) => {
      const ctx: StandingContext = {
        chatId: chat.id,
        botId: bot.id,
        account: accountOf(chat),
        runId: capture.run.id,
        signal: context.abortSignal,
        active: () => !context.abortSignal?.aborted,
      };
      return standing.run(name, args, ctx);
    };
  return [
    tool(
      'mail_archive',
      `Archive one message found with mail_search: take it out of the inbox. ${ONLY_IN_ARRIVAL}`,
      Type.Object(MAIL_FIELDS(Type), { additionalProperties: false }),
      handler('mail_archive'),
    ),
    tool(
      'mail_mark_read',
      `Mark one message found with mail_search as read. ${ONLY_IN_ARRIVAL}`,
      Type.Object(MAIL_FIELDS(Type), { additionalProperties: false }),
      handler('mail_mark_read'),
    ),
    tool(
      'mail_label',
      `Put one of the person's existing labels on one message found with mail_search. It cannot make a new label. ${ONLY_IN_ARRIVAL}`,
      Type.Object(
        { ...MAIL_FIELDS(Type), label: Type.String({ minLength: 1, maxLength: 100 }) },
        { additionalProperties: false },
      ),
      handler('mail_label'),
    ),
    tool(
      'calendar_hold',
      `Add a hold to the person's own Google Calendar, for example for an event in a mail. A hold has a title, a start and an end at most two days later, and no guests, so nobody is told. ${ONLY_IN_ARRIVAL}`,
      Type.Object(
        {
          title: Type.String({ minLength: 1, maxLength: 200 }),
          start: Type.String({ description: 'RFC 3339 with a timezone.' }),
          end: Type.String({ description: 'RFC 3339 with a timezone, after the start.' }),
          account: Type.Optional(Type.String({ minLength: 1, maxLength: 254 })),
        },
        { additionalProperties: false },
      ),
      handler('calendar_hold'),
    ),
  ];
}
