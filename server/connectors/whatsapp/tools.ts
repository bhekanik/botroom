import type { Type as TypeBuilder, TSchema } from 'typebox';
import { ApplicationFailure } from '../../access/index.ts';
import type { RunRow } from '../../store/index.ts';
import { botChatUrl } from '../managed/gmail-attribution.ts';
import type { WhatsAppService } from './service.ts';

type AssertPrivateConnection = (
  account: string,
  context: { chatId: string; botIds: string[] },
) => void;

type ToolChat = { id: string; lineage: string[] };
type ToolBot = { id: string; name?: string };
type ToolCapture = { run: RunRow; stopEpoch: number; route: string };
type ToolFactory<Tool> = <Args>(
  name: string,
  description: string,
  parameters: TSchema,
  run: (
    args: Args,
    api: { taskId: string },
    ctx: { abortSignal?: AbortSignal },
    chat: ToolChat,
    bot: ToolBot,
    capture: ToolCapture,
  ) => unknown,
  listed: boolean,
) => Tool;

type WhatsAppPolicy = {
  decideToolCall(call: {
    name: string;
    args: Record<string, unknown>;
    chatId: string;
    botId: string;
    account: string;
    principals: string[];
    rootRunId: string;
    trust: Record<string, unknown>;
    requestKey: string;
    deadline: number;
    review?: {
      words: string;
      title: string;
      reason: string;
      destination: string;
    };
  }):
    | { decision: string; reason?: string; cardId?: string; card?: { id: string } | null }
    | null
    | undefined;
};

const NOT_SET_UP =
  'WhatsApp isn’t connected for this account. Offer the person an inline setting card right in this chat via propose_setting (load it with tool_search if needed) with setting "open_settings" and value { section: "whatsapp" } instead of telling them to hunt through Settings.';

export function buildWhatsAppTools<Tool>({
  tool,
  Type,
  whatsapp,
  assertPrivate,
  accountOf,
  policy,
  trustOfRoot,
  scheduledRoot,
  initiativeRoot,
  heartbeatRoot,
  store,
  continuations,
  publicOrigin,
}: {
  tool: ToolFactory<Tool>;
  Type: typeof TypeBuilder;
  whatsapp?: WhatsAppService | null;
  assertPrivate?: AssertPrivateConnection | null;
  accountOf: (chat: ToolChat) => string;
  policy: WhatsAppPolicy;
  trustOfRoot: (rootRunId: string) => Record<string, unknown>;
  scheduledRoot: (rootRunId: string) => unknown;
  initiativeRoot: (rootRunId: string) => unknown;
  heartbeatRoot?: (rootRunId: string) => unknown;
  store: { run(chatId: string): RunRow | undefined };
  continuations: {
    watchExternal(kind: string, id: string, chatId: string, run: RunRow | undefined): unknown;
  };
  publicOrigin?: () => string | null;
}) {
  if (!whatsapp) return [] as Tool[];
  return [
    tool<{ message: string }>(
      'whatsapp_send',
      'Send a WhatsApp message from this account’s linked bot WhatsApp number directly to the account owner’s own WhatsApp number. Automatically prefixes your bot name and adds a link back to this Botroom chat. Cannot message external people.',
      Type.Object(
        {
          message: Type.String({
            minLength: 1,
            maxLength: 8000,
            description: 'Plain-text WhatsApp message to send to the owner.',
          }),
        },
        { additionalProperties: false },
      ),
      async (args, api, _ctx, chat, bot, capture) => {
        const account = accountOf(chat);
        assertPrivate?.(account, { chatId: chat.id, botIds: [...chat.lineage, bot.id] });
        const ownerPhone = whatsapp.ownerPhoneOf(account);
        if (!ownerPhone || !whatsapp.isConnected(account)) {
          return { status: 'not_connected', notice: NOT_SET_UP };
        }
        const rootRunId = capture.run.rootRunId;
        const decision = policy.decideToolCall({
          name: 'whatsapp_send',
          args: { message: args.message },
          chatId: chat.id,
          botId: bot.id,
          account,
          principals: [...chat.lineage, bot.id],
          rootRunId,
          trust: {
            ...trustOfRoot(rootRunId),
            scheduled: !!scheduledRoot(rootRunId),
            initiative: !!initiativeRoot(rootRunId),
            heartbeat: !!heartbeatRoot?.(rootRunId),
          },
          requestKey: `tool-${api.taskId}`,
          deadline: capture.run.deadline,
          review: {
            words: 'send you a WhatsApp message',
            title: 'Send you a WhatsApp message',
            reason: `Send a WhatsApp message to ${ownerPhone}.`,
            destination: ownerPhone,
          },
        });
        if (decision?.decision === 'ask' && decision.cardId) {
          continuations.watchExternal('decision', decision.cardId, chat.id, store.run(chat.id));
          return {
            status: 'needs_owner_approval',
            cardId: decision.cardId,
            reason: decision.reason,
            notice:
              'Nothing was sent yet. The person sees an approval card in this chat. If they allow it, call whatsapp_send again with the same message.',
          };
        }
        if (decision && decision.decision !== 'allow') {
          throw new ApplicationFailure(
            'operation_denied',
            decision.reason || 'Policy blocked this WhatsApp message.',
            'not_accepted',
            'policy_blocked',
          );
        }
        const chatUrl = botChatUrl(
          publicOrigin?.() || process.env.BOTROOM_PUBLIC_ORIGIN || '',
          bot.id,
        );
        return whatsapp.sendToOwner(account, {
          message: args.message,
          botId: bot.id,
          botName: bot.name,
          chatId: chat.id,
          chatUrl,
          runId: capture.run.id,
          priority: 'tool',
        });
      },
      true,
    ),
  ];
}
