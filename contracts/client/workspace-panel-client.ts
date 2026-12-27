import { z } from '../schemas/schema.ts';
import { UserRequestSchema, UserRequestPageSchema } from '../schemas/user-requests.ts';
export { UserRequestSchema, UserRequestPageSchema } from '../schemas/user-requests.ts';
import { KnowledgeNote as NoteSchema } from '../schemas/knowledge.ts';
import { SpecSchema } from './workspace-client.ts';
import {
  bool,
  int,
  outputList as list,
  outputMaybe as maybe,
  num,
  optText,
  record,
  strings,
  text,
} from './client-values.ts';

export const EndingSchema = z.looseObject({
  source: z.enum(['wake', 'schedule', 'helper', 'delegate', 'job']),
  outcome: z.enum(['accepted', 'not_accepted', 'unknown']),
  reasonCode: optText,
  failure: optText,
  provider: optText,
  at: num,
});
export const SuppressedBySchema = z.looseObject({ text: optText });
export const DeliverySchema = z.looseObject({
  id: text,
  botId: text,
  chatId: text,
  source: z.enum(['wake', 'schedule', 'helper', 'delegate']),
  subject: optText,
  outcome: z.enum(['accepted', 'not_accepted', 'unknown']),
  reasonCode: optText,
  failure: optText,
  provider: optText,
  at: num,
});
export const ScheduleSchema = z.looseObject({
  id: text,
  botId: text,
  chatId: text,
  prompt: text,
  spec: SpecSchema,
  nextDue: num,
  enabled: bool,
  revision: int,
  watchProblem: z.literal('read_failed').nullable().optional(),
  watchLastArrival: z.number().nullable().optional(),
  ending: maybe(EndingSchema),
  suppressedBy: maybe(SuppressedBySchema),
  runsAsYou: z
    .unknown()
    .optional()
    .transform((v) => v !== false)
    .pipe(z.boolean()),
});
export const WatchSchema = z.looseObject({
  id: text,
  workItemId: text,
  url: text,
  everyMinutes: int,
  lastChanged: num,
  nextCheck: num,
  failures: int,
});
export const GoalLineSchema = z.looseObject({
  sink: text,
  hosts: z.array(z.string()).optional(),
  recipients: z.array(z.string()).optional(),
});
export const GoalSchema = z.looseObject({
  state: z.enum(['working', 'limit', 'ended']),
  spentMicros: num,
  spendLimitMicros: num,
  endsAt: num,
  endReason: optText,
  cardId: text,
  lines: list(GoalLineSchema),
});
export const WorkItemSchema = z.looseObject({
  id: text,
  title: text,
  kind: text,
  status: text,
  pauseProblem: z.string().nullable().optional(),
  canControl: z.boolean().optional(),
  doneWhen: text,
  nextAction: optText,
  nextActionAt: num,
  waitingOn: optText,
  authority: text,
  priority: int,
  evidence: optText,
  revision: int,
  chatId: optText,
  source: optText,
  created: num,
  updated: num,
  closed: num,
  lastRunId: optText,
  lastOutcome: optText,
  watch: maybe(WatchSchema),
  goal: maybe(GoalSchema),
  ending: maybe(EndingSchema),
});
export const DreamRollbackSchema = z.looseObject({
  available: bool,
  noteCount: num,
  undoneAt: num,
});
export const DreamJobSchema = z.looseObject({
  id: text,
  chatId: optText,
  status: text,
  created: num,
  deadline: num,
  report: record,
  rollback: maybe(DreamRollbackSchema),
});
export const DreamStateSchema = z.looseObject({
  jobs: list(DreamJobSchema),
  settings: maybe(
    z.looseObject({ enabled: bool, spec: maybe(z.looseObject({ time: text, timezone: text })) }),
  ),
});
export const RuleRowSchema = z.looseObject({
  id: text,
  rule: z.looseObject({
    scope: text,
    action: text,
    decision: text,
    botId: optText,
    workspaceId: optText,
    path: optText,
    pathPrefix: optText,
    resource: optText,
  }),
});
export const PolicySchema = z.looseObject({
  revision: int,
  catalog: record,
  rules: list(RuleRowSchema),
});
export const FileGrantSchema = z.looseObject({
  workerId: text,
  botId: text,
  workspaceId: text,
  action: text,
});
export const ArtifactSchema = z.looseObject({
  id: text,
  jobId: text,
  name: text,
  bytes: int,
  created: num,
  mine: z.boolean().optional(),
  inputEntryId: z.string().optional(),
});
export const CloudJobSchema = z.looseObject({
  id: text,
  requestId: text,
  created: num,
  owner: bool,
  state: text,
  computerId: optText,
  view: z.boolean().optional(),
  heldByYou: z.boolean().optional(),
  controlSince: z.number().nullable().optional(),
  controlExpiresAt: z.number().nullable().optional(),
  needsYou: z.boolean().optional(),
  needsReason: z.string().nullable().optional(),
  needsHost: z.string().nullable().optional(),
});
export const CloudSchema = z.looseObject({
  enabled: bool,
  persistent: z.boolean().optional(),
  budget: maybe(z.looseObject({ limitMs: num, usedMs: num })),
  computers: list(
    z.looseObject({
      id: text,
      role: text,
      state: text,
      problem: optText,
      lease: maybe(z.looseObject({ jobId: text, deadline: num, warning: bool })),
      botId: optText,
      sandbox: z.enum(['on', 'refused']).nullable().optional().catch(null),
      lastActivity: num,
      still: maybe(z.looseObject({ line: optText, version: num, waiting: bool })),
    }),
  ),
  jobs: list(CloudJobSchema),
  notice: text,
});
export const BotComputerSchema = z.looseObject({
  state: z.enum(['none', 'starting', 'running', 'stopped', 'needs_review']).catch('none'),
  host: optText,
  passedOver: list(
    z.looseObject({ name: text, reason: z.enum(['offline', 'full']).catch('offline') }),
  ),
  minutesThisMonth: num,
  controlledBy: z.enum(['you', 'bot']).nullable().catch(null).optional(),
  controlSince: z.number().nullable().optional(),
  controlExpiresAt: z.number().nullable().optional(),
  needsYou: z.boolean().optional(),
  needsReason: z.string().nullable().optional(),
  needsHost: z.string().nullable().optional(),
  privateRange: maybe(z.looseObject({ cidr: text, reason: text, expiresAt: num })),
});
const BotComputersSchema = z.preprocess(
  (raw) =>
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? Object.entries(raw).map(([botId, computer]) => ({ botId, computer }))
      : [],
  list(z.object({ botId: z.string(), computer: BotComputerSchema })),
);
export const JobDetailSchema = z.looseObject({
  id: text,
  chatId: optText,
  status: text,
  reason: text,
  reasonCode: optText,
  workerId: optText,
  created: num,
  input: z
    .looseObject({
      engine: optText,
      command: optText,
      action: optText,
      workspaceId: text,
      prompt: optText,
    })
    .catch({ engine: null, command: null, action: null, workspaceId: '', prompt: null }),
  result: maybe(
    z.looseObject({
      output: optText,
      error: optText,
      entries: z.unknown().optional(),
      truncated: bool,
      eventsTruncated: bool,
    }),
  ),
});
export const JobEventSchema = z.looseObject({
  id: int,
  kind: text,
  payload: z.unknown().optional(),
  created: num,
});
export const WorkerDetailSchema = z.looseObject({
  id: text,
  name: text,
  online: bool,
  revoked: bool,
});

export const PanelSnapshotClientSchema = z.looseObject({
  schedules: list(ScheduleSchema),
  knowledge: list(NoteSchema),
  work: list(WorkItemSchema),
  deliveries: list(DeliverySchema),
  userRequests: maybe(UserRequestPageSchema),
  dream: maybe(DreamStateSchema),
  policy: maybe(PolicySchema),
  access: maybe(z.looseObject({ fileGrants: list(FileGrantSchema) })),
  artifacts: list(ArtifactSchema),
  cloud: maybe(CloudSchema),
  botComputers: BotComputersSchema,
  jobs: list(JobDetailSchema),
  workers: list(WorkerDetailSchema),
});

export const CatalogEntrySchema = z
  .looseObject({ default: text, fields: strings })
  .catch({ default: '', fields: [] });

export const PANEL_VIEW_OUTPUTS = {
  PanelClientSchedule: ScheduleSchema,
  PanelClientWatch: WatchSchema,
  PanelClientWorkItem: WorkItemSchema,
  PanelClientEnding: EndingSchema,
  PanelClientDelivery: DeliverySchema,
  PanelClientGoal: GoalSchema,
  PanelClientRequest: UserRequestSchema,
  PanelClientRequests: UserRequestPageSchema,
  PanelClientDreamJob: DreamJobSchema,
  PanelClientDreamState: DreamStateSchema,
  PanelClientRuleRow: RuleRowSchema,
  PanelClientPolicy: PolicySchema,
  PanelClientFileGrant: FileGrantSchema,
  PanelClientArtifact: ArtifactSchema,
  PanelClientCloudJob: CloudJobSchema,
  PanelClientCloud: CloudSchema,
  PanelClientBotComputer: BotComputerSchema,
  PanelClientJobDetail: JobDetailSchema,
  PanelClientJobEvent: JobEventSchema,
  PanelClientWorkerDetail: WorkerDetailSchema,
  PanelClientSnapshot: PanelSnapshotClientSchema,
  PanelClientCatalogEntry: CatalogEntrySchema,
};
