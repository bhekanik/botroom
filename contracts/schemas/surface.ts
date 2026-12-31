import { BotRoster, GroupRoster } from './bot-roster.ts';
import { z } from 'zod';
import { OperationId } from './chat.ts';
import { GroupMessageTarget, GroupPostReceipt } from './group-messages.ts';

export const NoBody = z.strictObject({});
const Models = z.strictObject({
  provider: z.string().min(1).max(200),
  id: z.string().min(1).max(200),
});
const Context = z.string().min(1).max(200);

const ModelPair = z.object({ provider: z.string(), model: z.string() });
export const ChatStatus = z.object({
  id: z.string().min(1),
  botId: z.string().min(1),
  busy: z.boolean(),
  lastRunId: z.string().nullable(),
  lastRunStatus: z.string().nullable(),
  runStarted: z.number().nullable(),
  runDeadline: z.number().nullable(),
  lastRunCost: z.object({ amountMicros: z.number(), currency: z.string() }).nullable(),
  lastRunUsage: z
    .object({
      modelCalls: z.number(),
      inputTokens: z.number(),
      cacheReadTokens: z.number(),
      cacheWriteTokens: z.number(),
      outputTokens: z.number(),
      firstPromptTokens: z.number(),
    })
    .nullable(),
  pendingTeammateTask: z.boolean().nullable(),
  lifecycle: z
    .object({
      chatId: z.string(),
      revision: z.number(),
      resolved: z.boolean(),
      pinned: z.boolean(),
      excluded: z.boolean(),
    })
    .nullable(),
  conversationModel: z
    .object({ override: ModelPair.nullable(), effective: ModelPair, revision: z.number() })
    .nullable(),
  conversationThinking: z
    .object({ override: z.enum(['low', 'medium', 'high']).nullable(), revision: z.number() })
    .nullable(),
  requestedModel: ModelPair.nullable(),
  groupId: z.string().nullable(),
});
export const CHAT_STATUS_FIELDS = Object.keys(
  ChatStatus.shape,
) as (keyof typeof ChatStatus.shape)[];
export const Workspace = z.looseObject({
  bots: z.array(
    z.looseObject({ id: z.string().min(1), name: z.string(), roster: BotRoster.optional() }),
  ),
  chats: z.array(
    z.looseObject({ id: z.string().min(1), botId: z.string().min(1), title: z.string() }),
  ),
  groups: z
    .array(z.looseObject({ id: z.string().min(1), roster: GroupRoster.optional() }))
    .optional(),
  models: z.array(z.looseObject({ provider: z.string(), id: z.string() })).optional(),
  workers: z.array(z.looseObject({ id: z.string() })).optional(),
  jobs: z.array(z.looseObject({ id: z.string() })).optional(),
  view: z
    .looseObject({ entries: z.array(z.unknown()) })
    .nullable()
    .optional(),
  attention: z
    .looseObject({ context: z.string(), count: z.number().int().nonnegative().optional() })
    .optional(),
  viewer: z.looseObject({ owner: z.boolean() }),
});
export const WorkspaceQuery = z
  .strictObject({
    chat: z.string().min(1).optional(),
    transcript: z.literal('none').optional(),
    scope: z.literal('chat').optional(),
  })
  .refine((query) => !query.scope || !!query.chat);
export const WORKSPACE_ACCOUNT_FIELDS = [
  'bots',
  'chats',
  'groups',
  'people',
  'viewer',
  'models',
  'modelSettings',
  'backgroundModels',
  'modelFallback',
  'preferred',
  'activity',
  'activityCursor',
  'dreamAll',
  'localTools',
  'outsideTools',
  'workers',
  'computerAudit',
  'connectorChecks',
  'schedules',
  'settings',
  'policy',
  'access',
  'botComputers',
  'integrations',
  'deliveries',
  'doctorSettings',
  'sharingAudit',
  'secrets',
  'viewSettings',
  'starterBotSeeded',
] as const;
export const WORKSPACE_CHAT_ATTENTION_FIELDS = ['received', 'unread'] as const;
export const WorkspaceChatScope = z.looseObject({
  view: z
    .looseObject({ entries: z.array(z.unknown()) })
    .nullable()
    .optional(),
  attention: z
    .looseObject({
      context: z.string(),
      received: z.array(z.unknown()),
      unread: z.array(z.unknown()),
    })
    .optional(),
});

export const ChatRetry = z.strictObject({
  operationId: OperationId,
  model: Models.optional(),
  scope: z.enum(['once', 'chat']).optional(),
  regenerate: z.boolean().optional(),
  content: z.string().optional(),
  expectedRunId: z.string().min(1).max(200).optional(),
});
export const ChatRetried = z.looseObject({
  id: z.union([z.string().min(1), z.number().int().safe()]),
  replayed: z.boolean().optional(),
  chatModel: z
    .looseObject({
      auditId: z.number().int().optional(),
      revision: z.number().int().optional(),
      error: z.string().optional(),
    })
    .optional(),
});

const Addressed = z.array(z.string().min(1)).max(32);
export const GroupMessage = z.strictObject({
  content: z.string(),
  addressed: Addressed.optional(),
  operationId: OperationId,
  replyTo: GroupMessageTarget.optional(),
});
export const GroupCreate = z.strictObject({
  name: z.string().optional(),
  people: z.array(z.string().min(1)).max(32),
  botIds: z.array(z.string().min(1)).max(32),
  persistent: z.boolean(),
  operationId: OperationId,
  message: z.strictObject({ content: z.string(), addressed: Addressed.optional() }).optional(),
});
export const GroupRetry = z.strictObject({
  botId: z.string().min(1),
  operationId: OperationId,
  model: Models.optional(),
});
export const GroupMember = z.union([
  z.strictObject({ person: z.string().min(1), add: z.boolean(), operationId: OperationId }),
  z.strictObject({ botId: z.string().min(1), add: z.boolean(), operationId: OperationId }),
]);
export const GroupSettings = z.strictObject({
  name: z.string().optional(),
  persistent: z.boolean().optional(),
  operationId: OperationId,
});
export const GroupRead = z.strictObject({
  through: z.number().int().nonnegative().safe().optional(),
});
export const GroupOperation = z.strictObject({ operationId: OperationId });
export const GroupTranscriptQuery = z.strictObject({
  before: z.string().min(1).max(800).optional(),
  after: z.string().min(1).max(800).optional(),
  entry: z.string().min(1).max(800).optional(),
  limit: z
    .string()
    .regex(/^(?:[1-9]|[1-9][0-9]|1[0-9]{2}|200)$/)
    .optional(),
});
export const GroupTranscript = z.looseObject({
  group: z.looseObject({ id: z.string().min(1), name: z.string(), revision: z.number().int() }),
  items: z.array(z.looseObject({ kind: z.enum(['person', 'system', 'bot']), id: z.string() })),
  readThrough: z.number().int(),
  window: z
    .object({
      start: z.number().int().nonnegative(),
      firstId: z.string().nullable(),
      lastId: z.string().nullable(),
      total: z.number().int().nonnegative(),
      hasEarlier: z.boolean(),
      hasLater: z.boolean(),
    })
    .optional(),
});
export const GroupCreated = z.looseObject({ id: z.string().min(1) });
export const GroupPosted = GroupPostReceipt;
export const GroupChanged = z.looseObject({ ok: z.literal(true).optional() });

export { LibraryList, LibrarySaved, LibraryRemoved, LibraryDeleted } from './library.ts';
export const LibrarySave = z.union([
  z.strictObject({
    entryId: z.union([z.string().min(1), z.number().int().safe()]),
    text: z.string(),
    name: z.string().optional(),
    operationId: OperationId,
  }),
  z.strictObject({
    entryId: z.union([z.string().min(1), z.number().int().safe()]),
    image: z.strictObject({ url: z.string().min(1), signature: z.string().min(1) }),
    operationId: OperationId,
  }),
]);
export const LibraryChange = z.strictObject({ context: Context });

export const PageChange = z.strictObject({ context: Context });
export const PageVisibility = z.strictObject({ context: Context, visibility: z.string().min(1) });
export const PageKeep = z.strictObject({ context: Context, keep: z.boolean() });
export const PageFromCard = z.strictObject({
  context: Context,
  callId: z.string().min(1).max(200),
});
export const PageExpiry = z.strictObject({
  context: Context,
  expiryDays: z.number().int().nonnegative().safe(),
});
export { PageRecord, PageList, PageOne, PageSettings } from './pages.ts';

export const SURFACE_OPERATIONS = [
  'workspace.read',
  'user_requests.read',
  'question.feedback',
  'chat.retry',
  'group.read',
  'group.create',
  'group.post',
  'group.retry',
  'group.mark_read',
  'group.member',
  'group.settings',
  'group.window.read',
  'group.leave',
  'group.restore',
  'library.list',
  'library.save',
  'library.remove',
  'library.delete_request',
  'page.list',
  'page.visibility',
  'page.keep',
  'page.delete',
  'page.from_card',
  'page_settings.read',
  'page_settings.set',
] as const;

export {
  GroupMessageTarget,
  GroupMessageQuote,
  GroupReactionSet,
  GroupMessageReactions,
  GroupMessageInteractionsRead,
  GroupMessageInteractionsView,
  GroupReactionReceipt,
  GroupWindowView,
} from './group-messages.ts';

export { UserRequestPageSchema as UserRequestsPage } from './user-requests.ts';
export { QuestionFeedbackInput, QuestionFeedbackReceipt } from './user-requests.ts';
