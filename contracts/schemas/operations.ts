import { BotRoster } from './bot-roster.ts';
import { z, JsonValue } from './schema.ts';
import { OperationId, SUBMIT_MESSAGE_LIMITS } from './chat.ts';
import { RunStop } from './decisions.ts';
import { SETTINGS_OPERATIONS } from './settings.ts';
import { DEVICE_OPERATIONS } from './devices.ts';
import { CALL_OPERATIONS } from './calls.ts';
import { MEETING_OPERATIONS } from './meetings.ts';
import { HEARTBEAT_OPERATIONS } from './heartbeats.ts';
import { PEOPLE_OPERATIONS } from './people.ts';
import { OUTBOUND_PHONE_OPERATIONS } from './outbound-phone.ts';
import { PROVIDER_OPERATIONS } from './providers.ts';
import { SURFACE_OPERATIONS } from './surface.ts';
import { SearchResults, SearchEventReceipt } from './search.ts';
import { BotActivity, BotFace } from './bot-view.ts';
import type { OperationEnvelope as OperationOutput } from '../generated/api-types.generated.ts';
export { BotActivity, BotFace } from './bot-view.ts';
export {
  SearchKind,
  SearchResult,
  SearchResults,
  SearchEvent,
  SearchEventReceipt,
} from './search.ts';
export { JsonValue };

export const CONTRACT_VERSION = '1' as const;
export const NativeId = z.union([z.string().min(1), z.number().int().safe()]);
export const OperationExecution = z.enum([
  'queued',
  'running',
  'waiting_for_approval',
  'succeeded',
  'failed',
  'cancelled',
  'interrupted',
  'unknown',
]);
export const PublicBlock = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('image'), data: z.string(), mimeType: z.string() }),
  z.object({ type: z.literal('toolCall'), id: z.string(), name: z.string(), arguments: JsonValue }),
]);
export const PublicMessage = z.object({
  role: z.enum(['user', 'assistant', 'toolResult']),
  content: z.array(PublicBlock),
  toolCallId: z.string().optional(),
  toolName: z.string().optional(),
  isError: z.boolean().optional(),
  timestamp: z.number().optional(),
  stopReason: z.string().optional(),
  api: z.string().optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
});
export const PublicEntry = z.object({ id: NativeId, model: z.array(PublicMessage) });
export type PublicEntryValue = z.infer<typeof PublicEntry>;

export const OperationReceipt = z.object({
  operationId: OperationId,
  operation: z.literal('chat.submit'),
  chatId: z.string().min(1),
  admission: z.literal('accepted'),
  execution: OperationExecution,
  native: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('run'),
      runId: z.string().min(1),
      submissionId: NativeId.optional(),
    }),
    z.object({ kind: z.literal('dream'), jobId: z.string().min(1) }),
  ]),
  result: z.object({ chatId: z.string().min(1), entryId: NativeId }).optional(),
  output: PublicEntry.optional(),
  report: JsonValue.optional(),
  errorCode: z.string().min(1).optional(),
});
export type OperationReceiptValue = z.infer<typeof OperationReceipt>;

export function parseOperationReceipt(input: unknown): OperationOutput['data'] {
  const result = OperationReceipt.safeParse(input);
  if (!result.success)
    throw new Error('Could not confirm your message. Reload to check before sending again.');
  return result.data;
}

export const BotSummary = z.object({
  id: z.string().min(1),
  name: z.string(),
  face: BotFace,
  activity: BotActivity.optional(),
  notificationsMuted: z.boolean().optional(),
  callOnNeedsYou: z.boolean().optional(),
  voice: z.string().nullable().optional(),
  roster: BotRoster.optional(),
  access: z.object({ groupOnly: z.boolean() }).optional(),
});
export const ChatSummary = z.object({
  id: z.string().min(1),
  botId: z.string().min(1),
  title: z.string(),
  busy: z.boolean(),
  canSend: z.boolean(),
  archived: z.boolean(),
  kind: z.string().nullable().optional(),
  groupId: z.string().nullable().optional(),
  preview: z.string().nullable().optional(),
  lastRunStatus: z.string().nullable().optional(),
  lastRunId: z.string().nullable().optional(),
  runStarted: z.number().nullable().optional(),
  stopRetry: RunStop.extend({ runId: z.string().min(1) })
    .nullable()
    .optional(),
});
export const BotComputerState = z.object({
  state: z.enum(['none', 'starting', 'running', 'stopped', 'needs_review']),
  host: z.string().nullable(),
  controlledBy: z.enum(['you', 'bot']).nullable().optional(),
  controlSince: z.number().nullable().optional(),
  controlExpiresAt: z.number().nullable().optional(),
  needsYou: z.boolean().optional(),
  needsReason: z.string().nullable().optional(),
  needsHost: z.string().nullable().optional(),
});
export const ChatState = z.object({
  bots: z.array(BotSummary),
  chats: z.array(ChatSummary),
  selected: z.string().nullable(),
  activityPosition: z
    .object({ epoch: z.uuid(), cursor: z.string().regex(/^\d{1,16}$/) })
    .optional(),
  settings: z
    .object({ timezone: z.string().nullable(), callsOn: z.boolean().optional() })
    .optional(),
  view: z.object({ entries: z.array(PublicEntry), window: JsonValue.optional() }).nullable(),
  attention: z.object({ count: z.number().int().nonnegative() }).optional(),
  botComputers: z.record(z.string(), BotComputerState).optional(),
});
export type ChatStateValue = z.infer<typeof ChatState>;

export const MEMORY_OPERATIONS = [
  'about_you.read',
  'about_you.export',
  'about_you.add',
  'about_you.update',
  'about_you.remove',
  'about_you.restore',
  'about_you.forget',
  'about_you.setting',
  'knowledge.search',
  'knowledge.read',
  'knowledge.export',
  'knowledge.save',
  'knowledge.forget',
  'knowledge.share',
  'knowledge.restore',
  'knowledge.rebuild',
  'skills.read',
  'skills.change',
  'user_skill.list',
  'user_skill.read',
  'user_skill.create',
  'user_skill.update',
  'user_skill.state',
  'user_skill.scope',
  'user_skill.parse',
  'user_skill.upload',
  'skill_draft.approve',
  'skill_draft.reject',
] as const;

export const SCHEDULE_OPERATIONS = [
  'work.pause',
  'work.resume',
  'schedules.read',
  'schedule.preview',
  'schedule.create',
  'schedule.enable',
  'schedule.run',
  'schedule.snooze',
  'schedule.skip',
  'schedule.edit',
  'schedule.delete',
  'schedule.standing',
  'standing_action.undo',
  'schedule_proposal.decide',
  'schedule_change.decide',
] as const;
export const DREAM_OPERATIONS = [
  'dream.start',
  'dream.stop',
  'dream.undo',
  'dream.preview',
  'dream.configure',
  'dream.exclusion',
  'dream_all.start',
  'dream_all.stop',
  'dream_all.preview',
  'dream_all.configure',
] as const;

export const COMPUTER_OPERATIONS = [
  'computer.enroll',
  'computer.enrollment',
  'computer.boundary',
  'computer.revoke',
  'computer.access',
  'computer.tools',
  'computer.tools_undo',
  'job.submit',
  'job.cancel',
  'job.events',
  'native_session.reset',
  'bot_computer.acquire',
  'bot_computer.act',
  'bot_computer.release',
  'bot_computer.stop',
  'bot_computer.clear',
  'bot_computer.private_range',
  'bot_computer.still',
  'bot_computer.actions',
  'bot_computer.view',
] as const;

export const TRUST_OPERATIONS = [
  'trust.read',
  'trust.computers',
  'capability.grant',
  'capability.revoke',
  'policy.rule_save',
  'policy.rule_revoke',
  'policy.auto_review',
  'policy.test',
  'policy_card.decide',
  'policy_card.narrow',
  'access_grant.revoke',
  'vault.read',
  'secret.add',
  'secret.update',
  'secret.replace',
  'secret.delete',
  'credential_request.answer',
  'token.list',
  'token.create',
  'token.revoke',
  'session.list',
  'session.revoke',
] as const;

export const Capabilities = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  operations: z.array(
    z.enum([
      'message.interactions.read',
      'message.reaction.set',
      'state.read',
      'chat.submit',
      'operation.read',
      'approval.read',
      'approval.recheck',
      'approval.decide',
      'run.stop',
      'events.observe',
      'search.read',
      'search.event',
      'desk.open',
      'transcript.read',
      'attachment.upload',
      'attachment.delete',
      'resource.read',
      'run.details',
      'bot.list',
      'bot.read',
      'bot.create',
      'bot.rename',
      'name.release',
      'mentions.read',
      'mentions.apply',
      'face.set',
      'bot.delete',
      'conversation.clear',
      'bot.export',
      'bot.share',
      ...MEMORY_OPERATIONS,
      ...SCHEDULE_OPERATIONS,
      ...DREAM_OPERATIONS,
      ...COMPUTER_OPERATIONS,
      ...TRUST_OPERATIONS,
      ...PROVIDER_OPERATIONS,
      ...SURFACE_OPERATIONS,
      ...SETTINGS_OPERATIONS,
      ...DEVICE_OPERATIONS,
      ...CALL_OPERATIONS,
      ...MEETING_OPERATIONS,
      ...PEOPLE_OPERATIONS,
      ...HEARTBEAT_OPERATIONS,
      ...OUTBOUND_PHONE_OPERATIONS,
      'bot.notifications.update',
    ]),
  ),
  limits: z.object({
    messageCharacters: z.literal(SUBMIT_MESSAGE_LIMITS.messageCharacters),
    attachmentCount: z.literal(SUBMIT_MESSAGE_LIMITS.attachmentCount),
  }),
  clients: z
    .object({ apple: z.object({ minimumBuild: z.number().int().positive().safe() }) })
    .optional(),
});
export const ResponseMeta = z.object({
  requestId: z.uuid(),
  contractVersion: z.literal(CONTRACT_VERSION),
  epoch: z.uuid().optional(),
  cursor: z
    .string()
    .regex(/^\d{1,16}$/)
    .optional(),
});
export const envelope = <T extends z.ZodType>(data: T) => z.object({ data, meta: ResponseMeta });
export const OperationEnvelope = envelope(OperationReceipt);
export const StateEnvelope = envelope(ChatState);
export const CapabilitiesEnvelope = envelope(Capabilities);
export const SearchEnvelope = envelope(SearchResults);
export const SearchEventEnvelope = envelope(SearchEventReceipt);
export const ErrorEnvelope = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    retryable: z.boolean(),
    requestId: z.uuid(),
    operationId: z.uuid().optional(),
    outcome: z.enum(['not_accepted', 'accepted', 'unknown']).optional(),
    reason: z.string().optional(),
  }),
});
