import type { GoalLive, GoalTerms } from './goal-cards.ts';
import type { z } from 'zod';
import type { GmailSendEdit } from '../../contracts/index.ts';
import type { CapabilityScope, Confidentiality, LabelSource, TrustLabel } from '../trust/index.ts';
import type { EFFECTS } from './effects.ts';
import type { CardStatus } from './policy-card-states.ts';
import type { CardLine } from './task-card.ts';
import type { Crossing, PageState, ToolArgs } from './tool-sinks.ts';

export type EffectSpec = { readonly default: 'allow' | 'ask'; readonly fields: readonly string[] };
export type EffectAction =
  | 'inspect'
  | 'preference'
  | 'memory'
  | 'bot_create'
  | 'delegate'
  | 'schedule'
  | 'file_read'
  | 'file_list'
  | 'file_write'
  | 'command'
  | 'native'
  | 'cloud'
  | 'shell'
  | 'computer_run'
  | 'web_read'
  | 'connector_write'
  | 'connector_create'
  | 'home_control'
  | 'permission_proposal'
  | 'authority_proposal';
export type Effect = {
  action: EffectAction;
  workspaceId?: string;
  resource?: string;
  path?: string;
  command?: string;
  cwd?: string;
};
export type UncheckedFields = Record<string, unknown>;

export type RuleDecision = 'allow' | 'ask' | 'deny';
export type PolicyRule = {
  scope: 'global' | 'bot';
  action: EffectAction;
  decision: RuleDecision;
  botId?: string;
  workspaceId?: string;
  resource?: string;
  path?: string;
  pathPrefix?: string;
  program?: string;
  command?: string;
  hostPath?: string;
  exact?: boolean;
  hosts?: string[];
  methods?: string[];
  account?: string;
};
export type RuleRow = { id: string; rule: PolicyRule; created: number };
export type PolicyAuditRow = {
  id: number;
  revision: number;
  event: string;
  payload: string;
  created: number;
};
export type PolicySnapshot = {
  revision: number;
  autoReview: boolean;
  catalog: typeof EFFECTS;
  rules: RuleRow[];
  audit: PolicyAuditRow[];
};
export type EffectDecision = {
  decision: RuleDecision;
  reason: string;
  ruleId?: string | null;
  revision: number;
};

export type StoredCapability = {
  id: string;
  account: string;
  botId: string;
  sink: string;
  scope: string;
  dataClass: Confidentiality;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  createdBy: string;
  lastUsedAt: number | null;
};
export type CapabilityRow = Omit<StoredCapability, 'scope'> & { scope: CapabilityScope };
export type CapabilityGrant = {
  account: string;
  botId: string;
  sink: string;
  scope: ScopeInput;
  dataClass: Confidentiality;
  expiresAt: number | null;
  createdBy: string;
  cardId?: string;
  fingerprint?: unknown;
};
export type ScopeInput = { [Field in keyof CapabilityScope]?: unknown };
export type CapabilityOffer = {
  sink: string;
  scope: CapabilityScope;
  dataClass: Confidentiality;
  expiry: string;
  expiries: string[];
};
export type UsedCrossing = Omit<Crossing, 'host'> & { host?: string | null; reason?: unknown };
export type EgressAuditRow = {
  id: number;
  createdAt: number;
  jobId: string | null;
  workerId: string | null;
  botId: string | null;
  chatId: string | null;
  host: string | null;
  method: string | null;
  bytes: number | null;
  decision: string;
  capabilityId: string | null;
  reason: string | null;
  sink: string | null;
  dataClass: Confidentiality | null;
  account: string | null;
  botName: string;
};
export type TunnelRecord = {
  openedAt: number;
  jobId: string;
  workerId?: string | null;
  botId?: string | null;
  chatId?: string | null;
  host: unknown;
  closed?: boolean;
  bytesOut?: number | null;
  bytesIn?: number | null;
  capabilityId?: string | null;
  reason?: unknown;
  tunnelId: string;
};

export type JobInput = {
  kind: string;
  action?: string;
  workspaceId?: string;
  path?: string;
  command?: string;
  engine?: string;
  operation?: string;
  cwd?: string | null;
  workerId?: string;
};
export type CrossingSubject = {
  id?: string | null;
  chatId?: string | null;
  botId: string;
  requester?: string | null;
  labels?: string | null;
  untrusted?: number;
  unattended?: number;
  queueUnattended?: boolean;
  grants?: string[];
  workItem?: unknown;
  workerId?: string | null;
};
export type RecordedSubject = CrossingSubject & { input?: JobInput };
type JobFields = CrossingSubject & {
  id: string;
  chatId: string;
  deadline: number;
  principals: string;
  created?: number;
  dispatchedAt?: number | null;
  capabilityId?: string | null;
  status?: string;
};
export type PolicyJob = JobFields & { input: JobInput };
export type StoredJob = JobFields & { input: string; status: string };
export type RequestLabels = {
  integrity?: unknown;
  confidentiality?: unknown;
  sources?: LabelSource[] | null;
  unknown?: unknown;
};
export type RequestTrust = {
  labels?: RequestLabels | null;
  untrusted?: boolean;
  unattended?: boolean;
  initiative?: boolean;
  heartbeat?: boolean;
  scheduled?: boolean;
};
export type CardLabels = TrustLabel & { sources: unknown[]; unknown?: boolean };
export type ToolCardPayload = CardPayload & {
  tool: string;
  args: CallArgs;
  exact: string;
  botId: string;
  principals: string[];
};
export type TaskCardPayload = CardPayload & { rootRunId: string; botId: string; lines: CardLine[] };

export type StepInput = { type?: unknown; op?: unknown; url?: unknown };
export type CallArgs = ToolArgs & { action?: StepInput; brief?: unknown; jobId?: unknown };
export type ComputerReach = {
  hosts?: string[];
  contained?: boolean;
  publicProfile?: boolean;
  publicBrowsing?: boolean;
  publicWeb?: boolean;
  door?: { enabled?: boolean; hosts: string[]; room: number; leaseId: string };
};
export type WriteReview = { words: string; title: string; reason: string; destination: string };
export type ToolCallRequest = {
  name: string;
  args: CallArgs;
  chatId: string;
  botId: string;
  account?: string;
  principals: string[];
  rootRunId: string | null;
  trust?: RequestTrust;
  requestKey: string;
  deadline: number;
  page?: PageState;
  pageChanged?: boolean;
  reach?: ComputerReach | null;
  publicAuthorizationId?: string | null;
  publicBriefReview?: { reason?: string } | null;
  review?: WriteReview | null;
  grants?: string[] | null;
  cardless?: boolean;
  ownComputer?: boolean;
};
export type ConnectionWriteRequest = Pick<
  ToolCallRequest,
  'name' | 'args' | 'chatId' | 'botId' | 'principals' | 'rootRunId' | 'requestKey' | 'deadline'
> & { review: WriteReview; account: string; trust: RequestTrust };
export type ToolHopRequest = Pick<
  ToolCallRequest,
  'name' | 'args' | 'chatId' | 'botId' | 'account' | 'principals' | 'trust' | 'grants'
> & { rootRunId?: string | null; from?: string | null };
export type TaskProposal = {
  chatId: string;
  botId: string;
  account?: string;
  principals: string[];
  rootRunId: unknown;
  intent?: unknown;
  lines: unknown;
  trust?: RequestTrust;
  deadline: number;
  goal?: unknown;
  ownComputer?: boolean;
};
export type EgressGrantRequest = {
  chatId: string;
  botId: string;
  account?: string;
  principals: string[];
  rootRunId: string | null;
  host: unknown;
  step?: unknown;
  jobId?: unknown;
  deadline: number;
};
export type CapabilityUse = {
  capability: CapabilityRow | null;
  job: RecordedSubject;
  action: UsedCrossing;
  decision?: string;
};
export type BlockedEgress = {
  workerId?: string | null;
  botId?: string | null;
  chatId?: string | null;
  jobId?: string | null;
  host: unknown;
  reason?: unknown;
  at?: number;
};
export type CardRequest = {
  chatId: string;
  requestKey: string;
  payload: CardPayload;
  deadline: number;
  maxBytes?: number;
};

export type EmailEdit = z.infer<typeof GmailSendEdit>;
export type CardComputer = {
  id: string | undefined;
  name: string;
  access: string;
  boundary: 'approval-only' | 'none';
};
export type CardReview = {
  reason?: unknown;
  flagged?: unknown;
  ruleId?: string | null;
  destination?: string | string[] | null;
  words?: string;
  title?: string;
  grant?: string;
  write?: boolean;
};
export type AccessGrant =
  | {
      kind: 'worker_file';
      workerId: string;
      workspaceId: string;
      action: string;
      botId: string;
      minutes?: undefined;
    }
  | {
      kind: 'cloud_budget';
      minutes: number;
      botId: string;
      workerId?: undefined;
      workspaceId?: undefined;
      action?: undefined;
    };
export type CardPayload = {
  kind: string;
  jobId?: string;
  effect?: Effect;
  input?: JobInput;
  computer?: CardComputer;
  blocked?: { crossing: string };
  rememberRule?: UncheckedFields;
  hostOffer?: { hosts: string[] };
  tool?: string;
  args?: CallArgs;
  exact?: string;
  call?: string | null;
  page?: unknown;
  crossing?: Crossing;
  grantOnly?: boolean;
  egressHost?: string;
  cloudJobId?: string;
  outcome?: string;
  originalExact?: string;
  emailEdit?: EmailEdit;
  intent?: string;
  marked?: boolean;
  lines?: CardLine[];
  taskEnded?: boolean;
  live?: boolean;
  revoked?: boolean;
  goal?: GoalTerms & Partial<GoalLive>;
  rootRunId?: string | null;
  account?: string;
  botId?: string;
  principals?: string[];
  review?: CardReview;
  labels?: CardLabels;
  capabilityOffer?: CapabilityOffer;
  remembered?: boolean;
  granted?: boolean;
  capabilityIds?: string[];
  grantedExpiresAt?: number | null;
  change?: unknown;
  rule?: UncheckedFields;
  access?: AccessGrant;
  chatId?: string;
  before?: unknown;
  preview?: string;
  id?: string;
  expectedRevision?: number;
  action?: string;
  path?: string;
  question?: string;
  scope?: string;
};
export type StoredCard = {
  id: string;
  chatId: string;
  requestKey: string;
  fingerprint: string;
  revision: number;
  payload: string;
  status: CardStatus;
  deadline: number;
  created: number;
};
export type PolicyCard = Omit<StoredCard, 'payload'> & {
  payload: CardPayload;
  settled?: number | null;
};
export type CardDecisionInput = {
  id: string;
  fingerprint?: unknown;
  decision?: unknown;
  remember?: unknown;
  grant?: unknown;
  expiry?: unknown;
  scope?: unknown;
  dwellMs?: unknown;
  emailEdit?: unknown;
  goal?: unknown;
};
export type CardOutcome = {
  [field: string]: unknown;
  decision?: unknown;
  capabilityId?: string;
  capabilityIds?: string[];
  expiresAt?: number | null;
};

export type ComputerLevels = {
  level(workerId: string | undefined): string;
  name(workerId: string | undefined): string | null | undefined;
  account(workerId: string | undefined): string | null | undefined;
};
export type PublicBriefCheck = {
  id: string;
  chatId: string;
  rootRunId: string;
  botId: string;
  account: string;
  brief: string;
};
export type GoalApproval = {
  goal: GoalTerms & { endsAt: number };
  rootRunId: string;
  botId: string;
  account: string;
  cardId: string;
};
export type ReviewReceipt = {
  id: string;
  fingerprint: string;
  revision: number;
  reviewedAt: number;
};
