import type { Static, TSchema, Type as TypeBuilder } from '@earendil-works/pi-ai';
import type { Mandates } from './mandates.ts';
import type { WorkItem } from './work-items.ts';

type GoalChat = { id: string; lineage: string[]; parentId: string | null };
type GoalRun = { rootRunId: string; deadline: number };
type Handler<Args> = (
  args: Args,
  api: { taskId: string },
  context: unknown,
  chat: GoalChat,
  bot: { id: string },
  capture: { run: { rootRunId: string } },
) => unknown;
type ToolFactory<Tool> = <Schema extends TSchema>(
  name: string,
  description: string,
  parameters: Schema,
  execute: Handler<Static<Schema>>,
  safe?: boolean,
) => Tool;
type Proposal = { status: string; card?: { id: string } | null };

export type GoalToolDeps = {
  policy: { proposeTaskCard(proposal: Record<string, unknown>): Proposal };
  store: { run(chatId: string): GoalRun | undefined };
  workItems: { forChat(chatId: string, account: string): WorkItem[] };
  mandates: Pick<Mandates, 'live'>;
  accountOf(chat: GoalChat): string;
  isTaskRoot(chat: GoalChat, rootRunId: string): boolean;
  initiativeRoot(rootRunId: string): unknown;
  trustOfRoot(rootRunId: string): Record<string, unknown>;
  readonly continuations: {
    watchExternal(kind: 'decision', id: string, chatId: string, run: GoalRun | undefined): void;
  };
};

const DESCRIPTION =
  'Ask the person, on one card, to let you keep working on an open work item while they are away, over days. Use it when the work must go on with nobody present: waiting for replies, chasing, checking again later. Open the work item first (work_open), then list every send or read that would ask, as on propose_task_card; the list may be empty. The card shows the done-when, an end date (7 days by default) and a spend limit ($5 by default), which the person may change. Once approved, each wake of this item runs as a step of this request, with what the card lists and nothing wider. Paying, deleting the person’s things, changing settings and messaging anyone not listed are never covered.';

export function goalTools<Tool>({
  tool,
  Type,
  deps,
}: {
  tool: ToolFactory<Tool>;
  Type: typeof TypeBuilder;
  deps: GoalToolDeps;
}) {
  const line = Type.Object(
    {
      action: Type.Union([Type.Literal('read'), Type.Literal('send')]),
      hosts: Type.Optional(
        Type.Array(Type.String({ maxLength: 253 }), { minItems: 1, maxItems: 3 }),
      ),
      recipients: Type.Optional(
        Type.Array(Type.String({ maxLength: 320 }), { minItems: 1, maxItems: 3 }),
      ),
      address: Type.Optional(Type.String({ maxLength: 2000 })),
    },
    { additionalProperties: false },
  );
  return {
    goal: [
      tool(
        'propose_goal',
        DESCRIPTION,
        Type.Object(
          {
            workItemId: Type.String({ minLength: 1 }),
            intent: Type.String({ minLength: 1, maxLength: 300 }),
            lines: Type.Array(line, { maxItems: 6 }),
          },
          { additionalProperties: false },
        ),
        (args, _api, _ctx, chat, bot, capture) => {
          const rootRunId = capture.run.rootRunId;
          if (deps.initiativeRoot(rootRunId) || !deps.isTaskRoot(chat, rootRunId))
            throw new Error(
              'A goal is proposed only in the person’s own request, in their own conversation. Nothing was proposed.',
            );
          const account = deps.accountOf(chat);
          const item = deps.workItems
            .forChat(chat.id, account)
            .find((row) => row.id === args.workItemId);
          if (!item || item.chatId !== chat.id)
            throw new Error(
              'Open the work item in this conversation first (work_open), then propose the goal for it.',
            );
          if (deps.mandates.live(item.id))
            return {
              status: 'already_running',
              notice: 'The person already approved this goal. Carry on with it.',
            };
          const result = deps.policy.proposeTaskCard({
            chatId: chat.id,
            botId: bot.id,
            account,
            principals: [...chat.lineage, bot.id],
            rootRunId,
            intent: args.intent,
            lines: args.lines,
            trust: { ...deps.trustOfRoot(rootRunId), initiative: false },
            deadline: deps.store.run(chat.id)!.deadline,
            goal: { workItemId: item.id, title: item.title, doneWhen: item.doneWhen },
          });
          if (result.status !== 'needs_owner_approval')
            return {
              status: result.status,
              notice:
                result.status === 'approved'
                  ? 'The person approved this goal. Carry on.'
                  : 'The person declined this goal. Work on it only while they are here.',
            };
          deps.continuations.watchExternal(
            'decision',
            result.card!.id,
            chat.id,
            deps.store.run(chat.id),
          );
          return {
            status: 'needs_owner_approval',
            cardId: result.card!.id,
            notice:
              'The person sees one goal card. Do not read outside content or send anything on it until they decide; work that needs none of it can continue.',
          };
        },
        true,
      ),
    ],
  };
}
