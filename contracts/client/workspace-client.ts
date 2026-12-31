import { BotRoster, GroupRoster } from '../schemas/bot-roster.ts';
import { RunStop } from '../schemas/decisions.ts';
import { MessageQuote } from '../schemas/message-target.ts';
import type { SkillDraft } from '../generated/api-types.generated.ts';
import { z } from '../schemas/schema.ts';
import { AboutYouEntry as AboutYouEntrySchema } from '../schemas/about-you.ts';
import { SkillDraft as SkillProposalSchema } from '../schemas/skills.ts';
export { AboutYouEntrySchema, SkillProposalSchema };
const ACTIVITY_STATES = [
  'idle',
  'thinking',
  'writing',
  'working',
  'waiting',
  'needs-you',
  'done',
  'failed',
  'offline',
  'dreaming',
] as const;
import {
  text,
  optText,
  num,
  int,
  bool,
  strings,
  list as readList,
  outputList as list,
  outputMaybe as maybe,
  record,
  id,
} from './client-values.ts';
export { text, optText, num, int, bool, strings, list, maybe, record, id };

export const ModelRefSchema = z.looseObject({ provider: text, model: text });
export const DoctorViewSchema = z.looseObject({
  status: text,
  attempts: int,
  maxAttempts: int,
  nextAt: num,
  reason: optText,
  actionId: optText,
});
export const DoctorSettingsSchema = z.looseObject({
  enabled: bool,
  revision: int,
  waiting: int,
  lastGaveUpAt: num,
});
export type ServerActivity = {
  state: (typeof ACTIVITY_STATES)[number];
  chatId: string | null;
  label: string;
  since: string | null;
  needsYou: number;
  with?: string | null;
  target?: string | null;
  summary?: string | null;
};
export const ActivitySchema = z
  .looseObject({
    state: z.enum(ACTIVITY_STATES).exclude(['done']),
    chatId: optText,
    label: text,
    since: optText,
    needsYou: int,
    with: optText,
    target: optText,
    summary: optText,
  })
  .transform((a): ServerActivity => ({
    state: a.state,
    chatId: a.chatId,
    label: a.label,
    since: a.since,
    needsYou: Math.max(0, a.needsYou),
    with: a.with,
    target: a.target,
    summary: a.summary,
  }))
  .pipe(
    z.object({
      state: z.enum(ACTIVITY_STATES),
      chatId: z.string().nullable(),
      label: z.string(),
      since: z.string().nullable(),
      needsYou: z.number(),
      with: z.string().nullable().optional(),
      target: z.string().nullable().optional(),
      summary: z.string().nullable().optional(),
    }),
  );
const Sharee = z.looseObject({ key: text, name: optText });
export const BotAccessSchema = z.looseObject({
  mine: bool,
  owner: optText,
  sharedWith: list(Sharee),
  limited: bool,
  groupOnly: bool,
});
export const ChatAccessSchema = z.looseObject({
  mine: bool,
  owner: optText,
  canSend: z.boolean().optional().catch(undefined),
});
export const BotSchema = z.looseObject({
  id,
  name: text,
  instructions: text.optional(),
  provider: text,
  model: text,
  created: text,
  roster: maybe(BotRoster),
  activity: maybe(ActivitySchema),
  formerNames: strings,
  access: maybe(BotAccessSchema),
  callOnNeedsYou: bool,
  voice: maybe(text),
});
export const ChatSchema = z.looseObject({
  id,
  botId: text,
  title: text,
  parentId: optText,
  created: text,
  kind: optText,
  preview: optText,
  conversationModel: maybe(
    z.looseObject({
      override: maybe(ModelRefSchema),
      effective: maybe(ModelRefSchema),
      revision: int,
    }),
  ),
  conversationThinking: maybe(
    z.looseObject({ override: maybe(z.enum(['low', 'medium', 'high'])), revision: int }),
  ),
  lifecycle: maybe(z.looseObject({ revision: int, resolved: bool, pinned: bool, excluded: bool })),
  busy: bool,
  runStarted: num,
  runDeadline: num,
  lastRunStatus: optText,
  pendingTeammateTask: z.boolean().optional().catch(undefined),
  acknowledgement: maybe(
    z.object({
      runId: text,
      text: maybe(z.string().min(1).max(240)),
      plan: maybe(z.string().min(1).max(240)),
    }),
  ),
  lastRunId: optText,
  lastRunCost: maybe(z.looseObject({ amountMicros: num, currency: text })),
  access: maybe(ChatAccessSchema),
  groupId: optText,
  retry: maybe(
    z.looseObject({
      runId: text,
      canRetry: bool,
      failedModels: list(z.looseObject({ provider: text, id: text })),
      startedWork: bool.optional(),
    }),
  ),
  doctor: maybe(DoctorViewSchema),
  stopRetry: maybe(z.looseObject({ ...RunStop.shape, runId: text })),
});
const flag = z.boolean().optional().catch(undefined);
const PriceSchema = z.looseObject({ input: num, output: num, cacheRead: num });
export const ModelSchema = z.looseObject({
  provider: text,
  id,
  name: text,
  input: strings.optional(),
  visible: flag,
  older: flag,
  curated: flag,
  payPerUse: bool,
  lab: optText,
  tier: optText,
  price: maybe(PriceSchema),
  overCap: bool,
  intelligence: num,
  tokensPerSecond: num,
  contextWindow: num,
  needsSignIn: bool,
  custom: bool,
  group: optText,
  orchestratorEligible: flag,
  orchestratorBlockReason: optText,
});

export const ContentBlock = z.looseObject({
  type: text,
  text: optText,
  id: optText,
  name: optText,
  arguments: z.unknown().optional(),
  data: optText,
  mimeType: optText,
});
export const MessageSchema = z.looseObject({
  role: text,
  provider: z.string().optional().catch(undefined),
  model: z.string().optional().catch(undefined),
  content: z.preprocess(
    (value) => (typeof value === 'string' ? [{ type: 'text', text: value }] : value),
    list(ContentBlock),
  ),
  toolCallId: optText,
  isError: bool,
  errorMessage: optText,
  timestamp: num,
  stopReason: z.string().optional().catch(undefined),
  failure: maybe(z.looseObject({ kind: text, text: text, retryable: bool })).optional(),
  quiet: bool.optional(),
  scriptless: bool.optional(),
});
const MediaSignaturesSchema = z
  .unknown()
  .optional()
  .transform((v): Record<string, string> | undefined => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const out: Record<string, string> = {};
    for (const [url, signature] of Object.entries(v))
      if (
        url.startsWith('https://') &&
        url.length <= 2048 &&
        typeof signature === 'string' &&
        /^[A-Za-z0-9_-]{16,128}$/.test(signature)
      )
        out[url] = signature;
    return Object.keys(out).length ? out : undefined;
  })
  .pipe(z.record(z.string(), z.string()).optional());
const FaviconSignaturesSchema = z
  .unknown()
  .optional()
  .transform((v): Record<string, string> | undefined => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const out: Record<string, string> = {};
    for (const [host, signature] of Object.entries(v))
      if (
        host.length <= 253 &&
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
          host,
        ) &&
        typeof signature === 'string' &&
        /^[A-Za-z0-9_-]{16,128}$/.test(signature)
      )
        out[host] = signature;
    return Object.keys(out).length ? out : undefined;
  })
  .pipe(z.record(z.string(), z.string()).optional());
export const SourceSchema = z.looseObject({
  kind: text,
  id: text,
  name: text,
  at: maybe(num),
  url: z
    .string()
    .max(2048)
    .regex(/^https:\/\//)
    .optional()
    .catch(undefined),
});
export type ProvenanceSource = z.output<typeof SourceSchema>;
export const SentFileSchema = z.looseObject({ id: text, name: text, mime: text, status: text });
export const EntrySchema = z.looseObject({
  id: z.union([z.number(), z.string()]),
  model: list(MessageSchema),
  kind: optText,
  data: maybe(
    z.looseObject({
      retryOf: optText,
      edited: bool,
      runId: optText,
      owner: optText,
      continues: bool,
      after: optText,
      callId: optText,
      origin: optText,
      attachments: z.array(SentFileSchema).optional().catch(undefined),
    }),
  ),
  media: MediaSignaturesSchema,
  favicons: FaviconSignaturesSchema,
  head: z.union([z.number(), z.string()]).optional().catch(undefined),
  journalEntryId: optText,
  provenance: z.array(SourceSchema).optional().catch(undefined),
});
export const WindowSchema = z.looseObject({
  start: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  firstId: z.union([z.number(), z.string()]).nullable(),
  lastId: z.union([z.number(), z.string()]).nullable(),
  hasEarlier: z.boolean(),
  hasLater: z.boolean(),
});
export const ReceiptSchema = z.looseObject({ id: int, messageKey: text, kind: optText });
export const RecentWorkSchema = z.looseObject({
  runId: text,
  conversations: list(z.looseObject({ chatId: text, title: text, date: num, recap: text })),
  memories: list(z.looseObject({ title: text, text })),
});
export type RecentWork = z.infer<typeof RecentWorkSchema>;
export const ConversationGoalsSchema = z.object({
  revision: int,
  paused: bool,
  done: int,
  total: int,
  ended: z.boolean().catch(false),
  unfinished: int,
  items: list(
    z.object({
      text,
      status: z.enum(['pending', 'in_progress', 'done', 'cancelled']).catch('pending'),
      reason: z.string().optional().catch(undefined),
    }),
  ),
});
export type ConversationGoals = z.infer<typeof ConversationGoalsSchema>;
export const SteeringInboxSchema = z.object({
  items: list(
    z.object({
      id: z.union([z.string(), z.number()]),
      mode: z.literal('steer'),
      content: z.union([
        z.string(),
        z.array(z.object({ type: z.string(), text: z.string().optional() })),
      ]),
      entry: z.object({
        kind: z.literal('botroom.steer'),
        data: z.object({
          runId: z.string(),
          token: z.string(),
          replyTo: MessageQuote.optional().catch(undefined),
        }),
      }),
    }),
  ),
});
export const ViewSchema = z.looseObject({
  entries: list(EntrySchema),
  docs: record,
  window: maybe(WindowSchema),
  receipts: list(ReceiptSchema),
});

export const ConnectorCheckSchema = z.looseObject({
  workerId: text,
  computer: text,
  email: text,
  service: text,
  label: text,
  code: text,
  message: text,
  fix: text,
  checked: num,
  link: z
    .unknown()
    .transform((value): string | null =>
      typeof value === 'string' && /^https:\/\//.test(value) ? value : null,
    )
    .pipe(z.string().nullable()),
});

export const AttentionSchema = z.looseObject({
  context: text,
  count: int,
  chats: list(
    z.looseObject({
      chatId: text,
      botId: text,
      unread: int,
      replies: int,
      failures: int,
      pending: int,
      actionable: int,
    }),
  ),
  received: list(z.looseObject({ id: int, messageKey: text, kind: optText })),
  unread: list(z.looseObject({ id: int, messageKey: text })),
  items: list(
    z.looseObject({
      chatId: text,
      kind: text,
      target: text,
      eventId: num,
      messageKey: optText.optional(),
      at: maybe(z.number().finite()).optional(),
      crossing: optText.optional(),
      body: optText.optional(),
      priority: optText.optional(),
      groupId: optText.optional(),
      reply: optText.optional(),
    }),
  ),
});

const weekdays = z
  .unknown()
  .optional()
  .transform((v): number[] | null =>
    Array.isArray(v)
      ? [...new Set(v.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort(
          (a, b) => a - b,
        )
      : null,
  )
  .pipe(z.array(z.number()).nullable());
const monthDay = z
  .unknown()
  .optional()
  .transform((v): number | 'last' | null =>
    v === 'last'
      ? 'last'
      : typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 31
        ? v
        : null,
  )
  .pipe(z.union([z.number(), z.literal('last')]).nullable());
export const SpecSchema = z.looseObject({
  type: text,
  time: optText,
  timezone: optText,
  minutes: num,
  at: z.unknown().optional(),
  days: weekdays,
  day: monthDay,
  start: optText,
  end: optText,
  source: z
    .looseObject({ tool: optText, args: z.record(z.string(), z.unknown()).catch({}) })
    .nullable()
    .optional()
    .catch(null),
  label: optText,
  workItemId: optText,
  everyMinutes: num,
});
const Question = z.looseObject({ question: text, options: strings, key: optText });

export const ApprovalSchema = z.looseObject({
  id,
  jobId: text,
  workerId: optText,
  fingerprint: text,
  status: text,
  acknowledged: bool,
  created: num,
  updated: int,
  checkError: optText,
  released: bool,
  payload: z
    .looseObject({
      engine: text,
      kind: text,
      workspaceId: text,
      details: z.unknown().optional(),
      sessionId: text,
      deadline: num,
    })
    .catch({ engine: '', kind: '', workspaceId: '', details: null, sessionId: '', deadline: null }),
});
export const JobSchema = z.looseObject({
  id,
  chatId: optText,
  status: text,
  reason: text,
  workerId: optText,
  created: num,
  result: z.unknown().optional(),
  input: z
    .looseObject({ engine: optText, command: optText, action: optText, workspaceId: text })
    .catch({ engine: null, command: null, action: null, workspaceId: '' }),
});
export const WorkerSchema = z.looseObject({ id, name: text, online: bool, revoked: bool });
export const PolicyCardSchema = z.looseObject({
  id,
  chatId: text,
  fingerprint: text,
  revision: int,
  status: text,
  deadline: num,
  created: num,
  payload: z
    .looseObject({
      kind: text,
      question: text.optional(),
      path: optText,
      action: optText,
      rememberRule: z.unknown().optional(),
      credential: text.optional(),
      label: text.optional(),
      host: text.optional(),
    })
    .catch({ kind: '', question: '', path: null, action: null }),
});
export const PreferenceAuditSchema = z.looseObject({
  id: int,
  actor: text,
  setting: text,
  beforeValue: text,
  afterValue: text,
  created: num,
  batch: num,
});
export const IntentQuestionSchema = z.looseObject({
  id,
  chatId: text,
  fingerprint: text,
  revision: int,
  step: int,
  status: text,
  delivery: optText,
  created: num,
  questions: list(Question),
  question: maybe(Question),
  answers: strings,
});
export const OnboardingSchema = z.looseObject({
  botId: text,
  introChatId: optText,
  editorChatId: optText,
  status: text,
  step: int,
  revision: int,
  currentRevision: int,
  questions: list(Question),
  question: maybe(Question),
  answers: z
    .unknown()
    .optional()
    .transform((v) => {
      const out: Record<string, string> = {};
      if (v && typeof v === 'object' && !Array.isArray(v))
        for (const [k, value] of Object.entries(v)) out[k] = text.parse(value);
      return out;
    })
    .pipe(z.record(z.string(), z.string())),
  introduction: text,
  brief: text,
  currentResponsibility: text,
  conflict: bool,
});
export const SettingCardSchema = z.looseObject({
  id,
  chatId: text,
  setting: z.enum(['timezone', 'change']).catch('timezone'),
  change: maybe(
    z.looseObject({
      setting: text,
      input: z.record(z.string(), z.unknown()).catch({}),
      title: text,
      reason: text,
    }),
  ),
  status: text,
  currentTimezone: optText,
  suggestedTimezone: optText,
  timezone: optText,
  schedule: maybe(z.looseObject({ prompt: text, time: text })),
  reminderRequestId: optText,
  scheduleId: optText,
  proposalId: optText,
  created: num,
});
export const CredentialRequestSchema = z.looseObject({
  id,
  chatId: text,
  botId: text,
  kind: text,
  status: text,
  name: text,
  label: text,
  purpose: text,
  fingerprint: text,
  created: num,
  delivery: optText,
  fields: list(z.looseObject({ name: text, label: text, secret: bool, hint: optText })),
  use: z.looseObject({ hosts: strings, commands: strings }).catch({ hosts: [], commands: [] }),
  howTo: maybe(z.looseObject({ url: text, steps: strings })),
  retention: optText,
  autoFillArmed: z.boolean().optional().catch(undefined),
});
export const SecretSchema = z.looseObject({
  name: text,
  label: text,
  purpose: text,
  created: num,
  updated: num,
  lastUsed: num,
  readable: bool,
  botIds: strings,
  allBots: bool,
  fields: list(z.looseObject({ name: text, label: text, secret: bool })),
  use: z.looseObject({ hosts: strings, commands: strings }).catch({ hosts: [], commands: [] }),
});
export const ScheduleProposalSchema = z.looseObject({
  id,
  chatId: text,
  status: text,
  prompt: text,
  spec: SpecSchema,
  occurrences: list(z.number()),
  created: num,
});
const ScheduleStateSchema = z.looseObject({ prompt: text, spec: SpecSchema, enabled: bool });
export const ConstraintProposalSchema = z.looseObject({
  id,
  text: text,
  kind: text,
  quote: optText,
  status: text,
  created: num,
  decided: num,
  message: maybe(z.looseObject({ chatId: text, entryId: text })),
});
export type ConstraintProposal = z.infer<typeof ConstraintProposalSchema>;
export const ScheduleChangeSchema = z.looseObject({
  id,
  chatId: text,
  botId: text,
  status: text,
  note: optText,
  created: num,
  canDecide: bool,
  changes: list(
    z.looseObject({
      scheduleId: text,
      action: text,
      before: maybe(ScheduleStateSchema),
      after: maybe(ScheduleStateSchema),
    }),
  ),
});
export const ReminderRequestSchema = z.looseObject({
  runId: text,
  chatId: text,
  body: text,
  kind: optText,
  created: num,
  schedule: maybe(z.looseObject({ id: text, enabled: bool, spec: SpecSchema, nextDue: num })),
});
export const DreamSchema = z.looseObject({
  jobs: list(
    z.looseObject({ id: text, status: text, created: num, report: z.looseObject({}).catch({}) }),
  ),
});
export const DreamAllItemSchema = z.looseObject({
  botId: text,
  status: text,
  reason: optText,
  jobId: optText,
  chatId: optText,
  summary: maybe(z.looseObject({ covered: int, notes: int, resolved: int, reason: optText })),
});
export const DreamAllRunSchema = z.looseObject({
  id,
  status: text,
  created: num,
  finished: num,
  items: list(DreamAllItemSchema),
});
export const DreamAllSchema = z.looseObject({
  run: maybe(DreamAllRunSchema),
  nightly: z
    .looseObject({ enabled: int, total: int, time: optText, timezone: optText, mixed: bool })
    .catch({ enabled: 0, total: 0, time: null, timezone: null, mixed: false }),
});
export const AttachmentSchema = z.looseObject({
  id: text,
  chatId: text,
  name: text,
  status: text,
  mime: optText,
});

const LabelsSchema = z.looseObject({
  integrity: text,
  confidentiality: text,
  sources: list(SourceSchema),
});
const TrustView = z.looseObject({
  enabled: bool,
  labels: maybe(LabelsSchema),
  capabilities: list(
    z.looseObject({
      id: text,
      sink: text,
      scope: z.looseObject({ hosts: strings, recipients: strings }),
      dataClass: text,
      expiresAt: maybe(num),
      lastUsedAt: maybe(num),
    }),
  ),
  flags: z.looseObject({ approvalOnlyComputer: bool }),
});
const TrustSchema = z.preprocess((value) => {
  const legacy = LabelsSchema.safeParse(value);
  if (legacy.success && !(value && typeof value === 'object' && 'enabled' in value))
    return {
      enabled: true,
      labels: legacy.data,
      capabilities: [],
      flags: { approvalOnlyComputer: false },
    };
  const parsed = z
    .looseObject({
      enabled: bool,
      labels: maybe(LabelsSchema),
      capabilities: list(
        z.looseObject({
          id: text,
          sink: text,
          scope: z.looseObject({ hosts: strings, recipients: strings }),
          dataClass: text,
          expiresAt: maybe(num),
          lastUsedAt: maybe(num),
        }),
      ),
      flags: maybe(z.looseObject({ approvalOnlyComputer: bool })),
    })
    .safeParse(value);
  return parsed.success
    ? { ...parsed.data, flags: parsed.data.flags ?? { approvalOnlyComputer: false } }
    : null;
}, TrustView.nullable());
export const CompactionSchema = z.looseObject({
  id: text,
  chatId: text,
  reason: text,
  coveredCount: int,
  keptEntryId: text,
  summary: optText,
  status: text,
  created: num,
  generation: int,
  pinned: maybe(z.looseObject({ openWork: int })),
  audit: maybe(
    z.looseObject({
      keptEntries: num,
      trigger: optText,
      quality: optText,
      reason: optText,
      coveredAt: maybe(z.looseObject({ from: num, to: num })),
    }),
  ),
});
export type Compaction = z.output<typeof CompactionSchema>;
export const ContextStateSchema = z.enum(['settled', 'getting_long', 'condensed']);
export const ContextSchema = z.looseObject({
  state: ContextStateSchema,
  condensedEntries: num,
  compactionId: optText,
  technical: maybe(
    z.looseObject({ contextWindow: int, lastInputTokens: num, warnAt: int, compactAt: int }),
  ),
});
export type ConversationContext = z.output<typeof ContextSchema>;

export const StateSchema = z.looseObject({
  bots: list(BotSchema),
  chats: list(ChatSchema),
  models: list(ModelSchema),
  preferred: maybe(ModelSchema),
  approvals: list(ApprovalSchema),
  jobs: list(JobSchema),
  workers: list(WorkerSchema),
  policyCards: list(PolicyCardSchema),
  preferenceAudit: list(PreferenceAuditSchema),
  intentQuestions: list(IntentQuestionSchema),
  onboarding: maybe(OnboardingSchema),
  settingCards: list(SettingCardSchema),
  credentialRequests: list(CredentialRequestSchema),
  secrets: list(SecretSchema),
  skillProposals: list(SkillProposalSchema),
  scheduleProposals: list(ScheduleProposalSchema),
  scheduleChanges: list(ScheduleChangeSchema),
  reminderRequests: list(ReminderRequestSchema),
  todoOperations: list(z.looseObject({ chatId: text, status: text })),
  teammateTasks: list(
    z.object({
      requestId: text,
      childChatId: optText,
      targetBotId: text,
      status: z.enum(['pending', 'running', 'completed', 'failed', 'cancelled']),
    }),
  ),
  helperRuns: list(
    z.object({
      id: text,
      status: text,
      goal: text,
      model: optText,
      startedAt: int,
      endedAt: num,
      report: maybe(
        z.object({
          summary: text,
          findings: list(z.object({ text: text, citation: text })),
          limitations: strings,
        }),
      ),
    }),
  ),
  taskNotifications: strings,
  wakeResults: strings,
  wakeReplies: z.array(z.string().nullable()).optional().catch(undefined),
  wakeResultIds: z.array(z.string().nullable()).optional().catch(undefined),
  wakeResultTimes: z.array(z.number().nullable()).optional().catch(undefined),
  goalNotices: z
    .array(z.looseObject({ id: text, workItemId: text, text: text }))
    .optional()
    .catch(undefined),
  stopNotice: z.looseObject({ id: text, text: text }).optional().catch(undefined),
  constraintProposals: list(ConstraintProposalSchema),
  compactions: list(CompactionSchema),
  context: maybe(ContextSchema),
  progress: maybe(z.looseObject({ tool: text })),
  settings: z
    .looseObject({ timezone: optText, pageExpiryDays: num, callsOn: bool })
    .catch({ timezone: null, pageExpiryDays: null, callsOn: false }),
  dream: maybe(DreamSchema),
  dreamAll: maybe(DreamAllSchema),
  attachments: list(AttachmentSchema),
  attention: maybe(AttentionSchema),
  connectorChecks: list(ConnectorCheckSchema),
  doctorSettings: maybe(DoctorSettingsSchema),
  view: maybe(ViewSchema),
  groups: list(
    z.looseObject({
      id,
      name: text,
      owner: optText,
      mine: bool,
      persistent: bool,
      archived: bool,
      archivedAt: num,
      created: num,
      lastActivity: num,
      revision: int,
      people: list(z.looseObject({ key: text, name: optText, you: bool })),
      bots: strings,
      preview: text,
      unread: int,
      lastMessageId: int,
      botReplyAt: num,
      roster: maybe(GroupRoster),
      closing: maybe(z.looseObject({ at: num, reason: text })),
      closeError: optText,
    }),
  ),
  people: list(z.looseObject({ key: text, name: text, email: optText, you: bool })),
  sharingAudit: list(
    z.looseObject({
      id: int,
      at: num,
      subject: text,
      subjectId: text,
      action: text,
      actorName: optText,
      personName: optText,
    }),
  ),
  viewSettings: z.looseObject({ nerdView: bool }).catch({ nerdView: false }),
  aboutYou: maybe(z.looseObject({ used: bool, reason: optText, saved: list(AboutYouEntrySchema) })),
  recentWork: maybe(RecentWorkSchema),
  conversationGoals: maybe(ConversationGoalsSchema),
  runCosts: list(
    z.object({
      runId: text,
      started: int,
      at: int,
      amountMicros: maybe(z.number().finite()),
      tokens: int,
      local: z.boolean().optional().catch(undefined),
    }),
  ),
  tokenRuns: list(z.object({ runId: text, name: text })),
  trust: maybe(TrustSchema),
  starterBotSeeded: z.boolean().optional().catch(undefined),
});

export type WorkspaceState = z.output<typeof StateSchema>;
export type DreamAll = z.output<typeof DreamAllSchema>;
export type DreamAllRun = z.output<typeof DreamAllRunSchema>;
export type DreamAllItem = z.output<typeof DreamAllItemSchema>;
export type Bot = z.output<typeof BotSchema>;
export type Person = WorkspaceState['people'][number];
export type Group = WorkspaceState['groups'][number];
export type Chat = z.output<typeof ChatSchema>;
export type Model = z.output<typeof ModelSchema>;
export type Message = z.output<typeof MessageSchema>;
export type Block = z.output<typeof ContentBlock>;
export type Approval = z.output<typeof ApprovalSchema>;
export type Job = z.output<typeof JobSchema>;
export type PolicyCard = z.output<typeof PolicyCardSchema>;
export type PreferenceAudit = z.output<typeof PreferenceAuditSchema>;
export type { AboutYouEntry } from '../generated/api-types.generated.ts';
export type IntentQuestion = z.output<typeof IntentQuestionSchema>;
export type Onboarding = z.output<typeof OnboardingSchema>;
export type CredentialRequest = z.output<typeof CredentialRequestSchema>;
export type Secret = z.output<typeof SecretSchema>;
export type SettingCard = z.output<typeof SettingCardSchema>;
export type SkillProposal = SkillDraft;
export type ScheduleProposal = z.output<typeof ScheduleProposalSchema>;
export type ScheduleChange = z.output<typeof ScheduleChangeSchema>;
export type ReminderRequest = z.output<typeof ReminderRequestSchema>;
export type Spec = z.output<typeof SpecSchema>;
export type Attention = z.output<typeof AttentionSchema>;
export type RunCost = WorkspaceState['runCosts'][number];

export function parseState(raw: unknown): WorkspaceState {
  return StateSchema.parse(raw && typeof raw === 'object' ? raw : {});
}

export const WORKSPACE_VIEW_OUTPUTS = {
  WorkspaceClientModelRef: ModelRefSchema,
  WorkspaceClientSource: SourceSchema,
  WorkspaceClientSentFile: SentFileSchema,
  WorkspaceClientDoctorView: DoctorViewSchema,
  WorkspaceClientDoctorSettings: DoctorSettingsSchema,
  WorkspaceClientActivity: ActivitySchema,
  WorkspaceClientBotAccess: BotAccessSchema,
  WorkspaceClientChatAccess: ChatAccessSchema,
  WorkspaceClientBot: BotSchema,
  WorkspaceClientChat: ChatSchema,
  WorkspaceClientModel: ModelSchema,
  WorkspaceClientContentBlock: ContentBlock,
  WorkspaceClientMessage: MessageSchema,
  WorkspaceClientEntry: EntrySchema,
  WorkspaceClientWindow: WindowSchema,
  WorkspaceClientReceipt: ReceiptSchema,
  WorkspaceClientRecentWork: RecentWorkSchema,
  WorkspaceClientConversationGoals: ConversationGoalsSchema,
  WorkspaceClientSteeringInbox: SteeringInboxSchema,
  WorkspaceClientView: ViewSchema,
  WorkspaceClientConnectorCheck: ConnectorCheckSchema,
  WorkspaceClientAttention: AttentionSchema,
  WorkspaceClientSpec: SpecSchema,
  WorkspaceClientApproval: ApprovalSchema,
  WorkspaceClientJob: JobSchema,
  WorkspaceClientWorker: WorkerSchema,
  WorkspaceClientPolicyCard: PolicyCardSchema,
  WorkspaceClientPreferenceAudit: PreferenceAuditSchema,
  WorkspaceClientIntentQuestion: IntentQuestionSchema,
  WorkspaceClientOnboarding: OnboardingSchema,
  WorkspaceClientSettingCard: SettingCardSchema,
  WorkspaceClientCredentialRequest: CredentialRequestSchema,
  WorkspaceClientSecret: SecretSchema,
  WorkspaceClientScheduleProposal: ScheduleProposalSchema,
  WorkspaceClientScheduleChange: ScheduleChangeSchema,
  WorkspaceClientReminderRequest: ReminderRequestSchema,
  WorkspaceClientDream: DreamSchema,
  WorkspaceClientDreamAllItem: DreamAllItemSchema,
  WorkspaceClientDreamAllRun: DreamAllRunSchema,
  WorkspaceClientDreamAll: DreamAllSchema,
  WorkspaceClientAttachment: AttachmentSchema,
  WorkspaceClientCompaction: CompactionSchema,
  WorkspaceClientContextState: ContextStateSchema,
  WorkspaceClientContext: ContextSchema,
  WorkspaceClient: StateSchema,
};

export const TranscriptClientPage = z.object({
  entries: z.array(EntrySchema),
  window: WindowSchema,
  docs: z.record(z.string(), z.unknown()).optional(),
  receipts: z.array(ReceiptSchema).optional(),
});
const TranscriptRead = z.looseObject({
  entries: readList(EntrySchema),
  window: WindowSchema,
  docs: z.unknown().optional(),
  receipts: readList(ReceiptSchema),
});

export function parseTranscriptPage(input: unknown): z.output<typeof TranscriptClientPage> {
  const parsed = TranscriptRead.parse(input);
  const page: z.output<typeof TranscriptClientPage> = {
    entries: parsed.entries,
    window: parsed.window,
    receipts: parsed.receipts,
  };
  if (isRecord(parsed.docs)) page.docs = parsed.docs;
  return page;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
