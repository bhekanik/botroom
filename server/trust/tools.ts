import type { Static, TSchema, Type as TypeBuilder } from '@earendil-works/pi-ai';

interface ToolChat {
  id: string;
  lineage: string[];
}
interface ToolRun {
  rootRunId: string;
  deadline: number;
}
type ToolHandler<Args> = (
  args: Args,
  api: { taskId: string },
  context: unknown,
  chat: ToolChat,
  bot: { id: string },
  capture: { run: { rootRunId: string } },
) => unknown;
type ToolFactory<Tool> = <Schema extends TSchema>(
  name: string,
  description: string,
  parameters: Schema,
  execute: ToolHandler<Static<Schema>>,
  safe?: boolean,
) => Tool;
type TaskCardProposal = {
  status: string;
  card?: { id: string } | null;
  skipped?: { reason?: string }[];
};
interface TrustToolDeps {
  policy: {
    validate(rule: Record<string, unknown>): unknown;
    request(card: { chatId: string; requestKey: string; payload: unknown; deadline: number }): {
      id: string;
    };
    proposeTaskCard(proposal: Record<string, unknown>): TaskCardProposal;
  };
  store: { run(chatId: string): ToolRun | undefined };
  accessReviews: { prepare(args: Record<string, unknown>, chatId: string): { status?: unknown } };
  accountOf(chat: ToolChat): string;
  trustOfRoot(rootRunId: string): Record<string, unknown>;
  initiativeRoot(rootRunId: string): unknown;
  scheduledRoot(rootRunId: string): boolean;
  ownComputer?(botId: string): boolean;
  readonly continuations: {
    watchExternal(kind: 'decision', id: string, chatId: string, run: ToolRun | undefined): void;
  };
}

export function trustTools<Tool>({
  tool,
  Type,
  deps,
}: {
  tool: ToolFactory<Tool>;
  Type: typeof TypeBuilder;
  deps: TrustToolDeps;
}) {
  const { policy, store, accessReviews, accountOf, trustOfRoot, initiativeRoot, scheduledRoot } =
    deps;
  return {
    proposals: [
      tool(
        'propose_permission',
        'Prepare an exact owner-only inline review for a supported narrow rule. This never applies access. File rules require a configured workspace and exact relative path or directory prefix. The rule remains bounded by existing worker grants.',
        Type.Object(
          {
            action: Type.String(),
            decision: Type.String(),
            workspaceId: Type.Optional(Type.String()),
            path: Type.Optional(Type.String()),
            pathPrefix: Type.Optional(Type.String()),
            resource: Type.Optional(Type.String()),
          },
          { additionalProperties: false },
        ),
        (args, api, _ctx, chat, bot) => {
          const rule = policy.validate({ ...args, scope: 'global', botId: bot.id });
          const card = policy.request({
            chatId: chat.id,
            requestKey: `rule-${api.taskId}`,
            payload: {
              kind: 'rule',
              rule,
              notice: 'Policy does not create worker capabilities, credentials or host grants.',
            },
            deadline: store.run(chat.id)!.deadline,
          });
          deps.continuations.watchExternal('decision', card.id, chat.id, store.run(chat.id));
          return {
            status: 'needs_owner_approval',
            card,
            notice:
              'Only the authenticated human can save this exact rule. Nothing has been granted.',
          };
        },
        true,
      ),
      tool(
        'propose_access',
        'Prepare exact human review for an already configured typed worker-file scope, or a shared cloud limit within its configured ceiling. Cannot create a host root, native/shell grant, login, credentials or provider. Missing prerequisites return one truthful limitation. No authority is applied by this tool.',
        Type.Object(
          {
            kind: Type.Union([Type.Literal('worker_file'), Type.Literal('cloud_budget')]),
            workerId: Type.Optional(Type.String()),
            workspaceId: Type.Optional(Type.String()),
            action: Type.Optional(
              Type.Union(['read', 'write', 'list'].map((value) => Type.Literal(value))),
            ),
            minutes: Type.Optional(Type.Integer({ minimum: 1 })),
          },
          { additionalProperties: false },
        ),
        (args, api, _ctx, chat) => {
          const payload = accessReviews.prepare(args, chat.id);
          if (payload.status === 'unsupported') return payload;
          const card = policy.request({
            chatId: chat.id,
            requestKey: `access-${api.taskId}`,
            payload,
            deadline: store.run(chat.id)!.deadline,
          });
          deps.continuations.watchExternal('decision', card.id, chat.id, store.run(chat.id));
          return {
            status: 'needs_owner_approval',
            card,
            notice: 'Only an exact authenticated human decision can apply this bounded increase.',
          };
        },
        true,
      ),
      tool(
        'propose_task_card',
        'When the person’s request needs something that asks (sending a message or e-mail to a specific named recipient, or — only when you have no own computer and the task mixes private data with a composed site the person did not name — reading that site), call propose_task_card first, before any other tool, to list all of it on ONE plan card for the person. Each line is an action, read or send, with exact hosts (a read, or a send to a service) or exact recipients (a send): {"action":"send","recipients":["sam@example.com"]} or {"action":"read","hosts":["airbnb.com"]}. A read of a host the person did not name sends no query string; if it needs one, give the one exact https address instead of hosts, and the person sees and approves exactly it. Do not call propose_task_card when the recipient is still ambiguous (such as two saved contacts sharing a first name): finish any unblocked local or read-only parts first and call ask_user to clarify the recipient. Never list what needs no card: reading paired-workspace files (workspace_file), searching the public web (web_search) or reading public websites (web_read on search results or public pages, public_research, or browsing on your own computer), reading accounts or apps the person already connected (Gmail, Google Calendar, Drive, Sheets, Docs, GitHub, Microsoft To Do, Home Assistant — call their tools directly), reading a page the person pointed at or named, making a new private item (a sheet, note or draft) or using your own computer. Paying, deleting, changing a setting and running commands on the person’s computer cannot go on it and ask by themselves when the step comes. One card for the whole task: a second call returns the first one’s answer. Returns needs_owner_approval while the person decides, none_needed when nothing asks, approved or declined afterwards. Do not read outside content or send before it is approved.',
        Type.Object(
          {
            intent: Type.String({ minLength: 1, maxLength: 300 }),
            lines: Type.Array(
              Type.Object(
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
              ),
              { minItems: 1, maxItems: 6 },
            ),
          },
          { additionalProperties: false },
        ),
        (args, api, _ctx, chat, bot, capture) => {
          const rootRunId = capture.run.rootRunId;
          const result = policy.proposeTaskCard({
            chatId: chat.id,
            botId: bot.id,
            account: accountOf(chat),
            principals: [...chat.lineage, bot.id],
            rootRunId,
            intent: args.intent,
            lines: args.lines,
            trust: {
              ...trustOfRoot(rootRunId),
              initiative: !!initiativeRoot(rootRunId),
              scheduled: !!scheduledRoot(rootRunId),
            },
            ownComputer: !!deps.ownComputer?.(bot.id),
            deadline: store.run(chat.id)!.deadline,
          });
          if (result.status !== 'needs_owner_approval') {
            const notes =
              result.status === 'none_needed'
                ? [
                    ...new Set(
                      (result.skipped ?? [])
                        .map((line) => line.reason)
                        .filter(
                          (reason): reason is string =>
                            typeof reason === 'string' && reason.length > 0,
                        ),
                    ),
                  ]
                : [];
            return {
              status: result.status,
              notice:
                result.status === 'none_needed'
                  ? `Nothing on your list asks, so there is no card. Go ahead.${notes.length ? ` ${notes.join(' ')}` : ''}`
                  : result.status === 'approved'
                    ? 'The person approved this plan. Go ahead.'
                    : result.status === 'declined'
                      ? 'The person declined this plan. Do not do what was on it; finish what needs none of it and say what you did not do.'
                      : 'This task’s plan is no longer open. Do not do what needs it.',
            };
          }
          deps.continuations.watchExternal(
            'decision',
            result.card!.id,
            chat.id,
            store.run(chat.id),
          );
          return {
            status: 'needs_owner_approval',
            cardId: result.card!.id,
            notice:
              'The person sees one plan card in the chat. Nothing outside was read or sent. Do not read outside content or send anything until they decide; independent work that needs neither can continue.',
          };
        },
        true,
      ),
    ],
  };
}
