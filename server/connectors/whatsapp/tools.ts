import type { Type as TypeBuilder, TSchema } from 'typebox';
import { ApplicationFailure } from '../../access/index.ts';
import type { RunRow } from '../../store/index.ts';
import type { Vault } from '../../vault/index.ts';
import { botChatUrl } from '../managed/gmail-attribution.ts';
import { isInspectableTextMime } from './media-mime.ts';
import type { WhatsAppService } from './service.ts';
import { cardLabel, cardOf, whatsAppCardFields } from './tool-cards.ts';
import type { WhatsAppCardArgs } from './tool-cards.ts';
import { toolMark } from './run-marks.ts';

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
    | {
        decision: string;
        reason?: string;
        cardId?: string;
        card?: { id: string } | null;
      }
    | null
    | undefined;
};

export type ResolvedWhatsAppOutboundMedia = {
  bytes: Buffer;
  fileName: string;
  mime?: string | null;
};

export type ResolveWhatsAppMedia = (input: {
  account: string;
  chatId: string;
  botId: string;
  principals: string[];
  artifactId?: string;
  attachmentId?: string;
  path?: string;
  jobId?: string;
  fileName?: string;
}) => Promise<ResolvedWhatsAppOutboundMedia>;

export type SynthesizeWhatsAppVoiceNote = (input: {
  account: string;
  text: string;
  botId: string;
  chatId: string;
  signal?: AbortSignal;
}) => Promise<ResolvedWhatsAppOutboundMedia>;

type WhatsAppSendArgs = {
  message?: string;
  voiceNote?: boolean;
  artifactId?: string;
  attachmentId?: string;
  path?: string;
  jobId?: string;
  fileName?: string;
} & WhatsAppCardArgs;

const MAX_VAULT_TEXT_SCAN_BYTES = 256 * 1024;
const NOT_SET_UP =
  'WhatsApp isn’t connected for this account. Offer the person an inline setting card right in this chat via propose_setting (load it with tool_search if needed) with setting "open_settings" and value { section: "whatsapp" } instead of telling them to hunt through Settings.';

export function buildWhatsAppTools<Tool>({
  tool,
  Type,
  whatsapp,
  resolveMedia,
  synthesizeVoiceNote,
  vault,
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
  resolveMedia?: ResolveWhatsAppMedia | null;
  synthesizeVoiceNote?: SynthesizeWhatsAppVoiceNote | null;
  vault?: Pick<Vault, 'leaks'> | null;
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
    tool<WhatsAppSendArgs>(
      'whatsapp_send',
      'Send a WhatsApp text message, spoken text-to-speech voice note, file (image, video, PDF, audio, or document up to 25 MB), map location, contact card, or poll from this account’s linked bot number directly to the account owner’s WhatsApp number. Give message, set voiceNote: true with message to synthesize and send an audio voice note using the account’s configured TTS voice, or attach one file via artifactId, attachmentId, or a bot computer path with jobId (message becomes the caption). Give location for a place the person should open in their maps app, or contact for a phone number they should save or call. Give poll to let the person choose with one tap; the choice arrives as their next message. Cannot message external people.',
      Type.Object(
        {
          message: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 8000,
              description:
                'Plain-text WhatsApp message, spoken script when voiceNote is true, or caption when sending a file.',
            }),
          ),
          voiceNote: Type.Optional(
            Type.Boolean({
              description:
                'Set true to synthesize message into a spoken WhatsApp voice note using the account’s configured text-to-speech voice. Cannot be combined with artifactId, attachmentId, or path.',
            }),
          ),
          artifactId: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 200,
              description: 'Saved Library file or artifact ID from this chat or bot.',
            }),
          ),
          attachmentId: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 200,
              description: 'Chat attachment ID from this conversation.',
            }),
          ),
          path: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 1000,
              description: 'File path inside your bot computer home (requires jobId).',
            }),
          ),
          jobId: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 200,
              description: 'Job ID from cloud_acquire when sending a file by path.',
            }),
          ),
          fileName: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 200,
              description: 'Optional display filename for document attachments.',
            }),
          ),
          ...whatsAppCardFields(Type),
        },
        { additionalProperties: false },
      ),
      async (args, api, _ctx, chat, bot, capture) => {
        const account = accountOf(chat);
        const principals = [...chat.lineage, bot.id];
        assertPrivate?.(account, { chatId: chat.id, botIds: principals });
        const ownerPhone = whatsapp.ownerPhoneOf(account);
        if (!ownerPhone || !whatsapp.isConnected(account)) {
          return { status: 'not_connected', notice: NOT_SET_UP };
        }

        const mediaSources = [args.artifactId, args.attachmentId, args.path].filter(
          (value) => typeof value === 'string' && value.trim().length > 0,
        );
        if (mediaSources.length > 1) {
          throw new ApplicationFailure(
            'invalid_input',
            'Choose only one of artifactId, attachmentId, or path.',
          );
        }
        if (args.path && !args.jobId) {
          throw new ApplicationFailure(
            'invalid_input',
            'Give the jobId from cloud_acquire when sending a file by path.',
          );
        }
        if (args.jobId && !args.path) {
          throw new ApplicationFailure('invalid_input', 'jobId is used only together with path.');
        }
        const wantVoiceNote = args.voiceNote === true;
        const messageText = args.message?.trim() ?? '';
        const hasMedia = mediaSources.length === 1;
        if (wantVoiceNote && hasMedia) {
          throw new ApplicationFailure(
            'invalid_input',
            'Cannot combine voiceNote with artifactId, attachmentId, or path.',
          );
        }
        if (wantVoiceNote && !messageText) {
          throw new ApplicationFailure(
            'invalid_input',
            'Give message text to speak when voiceNote is true.',
          );
        }
        const card = cardOf(args, hasMedia || wantVoiceNote);
        if (!hasMedia && !card && !messageText) {
          throw new ApplicationFailure(
            'invalid_input',
            'Give a message or a file (artifactId, attachmentId, or path with jobId), a location, a contact or a poll.',
          );
        }

        const cardWords = card ? cardLabel(card) : '';
        const rootRunId = capture.run.rootRunId;
        const targetLabel =
          args.fileName?.trim() || args.path?.trim() || args.artifactId || args.attachmentId || '';
        const decision = policy.decideToolCall({
          name: 'whatsapp_send',
          args: { ...args },
          chatId: chat.id,
          botId: bot.id,
          account,
          principals,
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
            words: wantVoiceNote
              ? 'send you a voice note on WhatsApp'
              : hasMedia
                ? `send you a file over WhatsApp${targetLabel ? ` (${targetLabel})` : ''}`
                : card
                  ? `send you ${cardWords} on WhatsApp`
                  : 'send you a WhatsApp message',
            title: wantVoiceNote
              ? 'Send you a voice note on WhatsApp'
              : hasMedia
                ? 'Send you a file on WhatsApp'
                : card
                  ? `Send you ${cardWords} on WhatsApp`
                  : 'Send you a WhatsApp message',
            reason: wantVoiceNote
              ? `Send a spoken voice note to ${ownerPhone} on WhatsApp.`
              : hasMedia
                ? `Send a file${targetLabel ? ` (${targetLabel})` : ''} to ${ownerPhone} on WhatsApp.`
                : card
                  ? `Send ${cardWords} to ${ownerPhone} on WhatsApp.`
                  : `Send a WhatsApp message to ${ownerPhone}.`,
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
              'Nothing was sent yet. The person sees an approval card in this chat. If they allow it, call whatsapp_send again with the same arguments.',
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

        const words = [messageText, card ? JSON.stringify(card) : ''].filter(Boolean).join('\n');
        if (words && vault?.leaks(account, words)) {
          throw new ApplicationFailure(
            'operation_denied',
            'Blocked WhatsApp message because it appears to contain a saved secret.',
            'not_accepted',
            'secret_blocked',
          );
        }

        const runId = toolMark(
          capture.run.id,
          messageText || (card ? JSON.stringify(card) : targetLabel),
        );
        const chatUrl = botChatUrl(
          publicOrigin?.() || process.env.BOTROOM_PUBLIC_ORIGIN || '',
          bot.id,
        );
        if (wantVoiceNote) {
          if (!synthesizeVoiceNote) {
            throw new ApplicationFailure(
              'unavailable',
              'Voice note synthesis is not available in this runtime. Check Settings → Voice.',
            );
          }
          const introduction = whatsapp.introduction(account, bot);
          const synthesized = await synthesizeVoiceNote({
            account,
            text: `${introduction}${messageText}`,
            botId: bot.id,
            chatId: chat.id,
            signal: _ctx.abortSignal,
          });
          return whatsapp.sendMediaToOwner(account, {
            bytes: synthesized.bytes,
            fileName: args.fileName?.trim() || synthesized.fileName,
            mime: synthesized.mime,
            caption: null,
            introduced: Boolean(introduction),
            botId: bot.id,
            botName: bot.name,
            chatId: chat.id,
            chatUrl,
            includeLink: false,
            runId,
            priority: 'tool',
          });
        }
        if (card) {
          const target = {
            botId: bot.id,
            botName: bot.name,
            chatId: chat.id,
            runId,
            priority: 'tool' as const,
          };
          if (messageText)
            await whatsapp.sendToOwner(account, {
              ...target,
              message: messageText,
              includeLink: false,
            });
          return whatsapp.sendCardToOwner(account, card, target);
        }
        if (!hasMedia) {
          return whatsapp.sendToOwner(account, {
            message: messageText,
            botId: bot.id,
            botName: bot.name,
            chatId: chat.id,
            chatUrl,
            runId,
            priority: 'tool',
          });
        }

        if (!resolveMedia) {
          throw new ApplicationFailure(
            'unavailable',
            'Sending files over WhatsApp is not available in this runtime.',
          );
        }
        const resolved = await resolveMedia({
          account,
          chatId: chat.id,
          botId: bot.id,
          principals,
          artifactId: args.artifactId,
          attachmentId: args.attachmentId,
          path: args.path,
          jobId: args.jobId,
          fileName: args.fileName,
        });
        if (
          vault &&
          resolved.bytes.length <= MAX_VAULT_TEXT_SCAN_BYTES &&
          isInspectableTextMime(resolved.mime ?? '', resolved.fileName) &&
          vault.leaks(account, resolved.bytes.toString('utf8'))
        ) {
          throw new ApplicationFailure(
            'operation_denied',
            'Blocked WhatsApp file because it appears to contain a saved secret.',
            'not_accepted',
            'secret_blocked',
          );
        }
        return whatsapp.sendMediaToOwner(account, {
          bytes: resolved.bytes,
          fileName: resolved.fileName,
          mime: resolved.mime,
          caption: messageText || null,
          botId: bot.id,
          botName: bot.name,
          chatId: chat.id,
          chatUrl,
          includeLink: false,
          runId,
          priority: 'tool',
        });
      },
      true,
    ),
  ];
}
