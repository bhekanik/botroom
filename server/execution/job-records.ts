import { isReasonCode, plainReason, reasonStep } from '../../contracts/index.ts';
import type { PageManifest } from '../pages/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Engine, JobInput } from './job-input.ts';
import type { JobStatus } from './job-states.ts';

export type Timestamp = number;
export type Clock = () => Timestamp;
export type Db = DatabaseSync;
export type CountRow = { n: number };
export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheRead: number;
  cacheWrite: number;
};
export type ReportedResult = {
  exitCode: number;
  permissionDenials: number;
  engine: Engine;
  output?: unknown;
  error?: unknown;
  reason?: unknown;
  truncated?: unknown;
  eventsTruncated?: unknown;
  sessionId?: unknown;
  usage?: unknown;
  model?: unknown;
  name?: unknown;
  data?: unknown;
  entries?: unknown;
  bundle: PageManifest & { files: unknown[]; bytes: number };
};
export type ArtifactRef = { id: string; name: string; bytes: number; hash: string };
export type JobResult = {
  output: string;
  exitCode?: number;
  error?: string;
  reason?: string;
  truncated?: true;
  eventsTruncated?: true;
  permissionDenials?: number;
  sessionId?: string;
  engine?: Engine;
  usage?: TokenUsage;
  model?: string;
  name?: string;
  data?: string;
  encoding?: 'base64';
  entries?: { name: string; type: string }[];
  artifact?: ArtifactRef;
  pages?: { files: number; bytes: number };
};
export type NoComputerResult = { code: 'no_eligible_computer'; missing: string[]; error: string };
export type SubmittedLabels = { integrity?: unknown; confidentiality?: unknown; sources?: unknown };
export type JobRow = {
  id: string;
  requestKey: string;
  botId: string;
  chatId: string;
  input: string;
  requirements: string;
  status: JobStatus;
  reason: string;
  workerId: string | null;
  generation: number;
  deadline: Timestamp;
  created: Timestamp;
  updated: Timestamp;
  result: string | null;
  principals: string;
  received: number;
  dispatchedAt: Timestamp;
  mode: string;
  requester: string;
  untrusted: number;
  labels: string | null;
  capabilityId: string | null;
  egress: string | null;
  unattended: number;
  workItem: string | null;
  reasonCode: string | null;
  direct: number;
};
export type Job<Input extends JobInput = JobInput> = Readonly<
  Omit<JobRow, 'input' | 'requirements' | 'result'> & {
    input: Input;
    requirements: string[];
    result: JobResult | NoComputerResult | null;
  }
>;
type JobPolicyState =
  | 'untrusted'
  | 'unattended'
  | 'labels'
  | 'capabilityId'
  | 'workItem'
  | 'direct';
export type JobSubmission = {
  botId: string;
  chatId: string;
  requestId: string;
  authorizingBotIds?: string[];
  deadline?: Timestamp;
  todoOperationId?: string;
  account?: string;
  untrusted?: boolean;
  unattended?: boolean;
  labels?: SubmittedLabels | null;
  workItem?: string | null;
  direct?: boolean;
};

const USAGE_KEYS = ['inputTokens', 'outputTokens', 'cacheRead', 'cacheWrite'];
export function safeUsage(value: unknown): TokenUsage | null {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    return null;
  if (Object.keys(value).some((key) => !USAGE_KEYS.includes(key))) return null;
  const out: Record<string, number> = {};
  for (const key of USAGE_KEYS) {
    const n = (value as Record<string, number>)[key] ?? 0;
    if (!Number.isSafeInteger(n) || n < 0 || n > 1e12) return null;
    out[key] = n;
  }
  return out as TokenUsage;
}
export const decode = <Row extends JobRow | undefined>(row: Row) =>
  (row && {
    ...row,
    input: JSON.parse(row.input),
    requirements: JSON.parse(row.requirements),
    result: row.result ? JSON.parse(row.result) : null,
  }) as unknown as Row extends JobRow ? Job : undefined;
export function jobLabels(labels: SubmittedLabels | null | undefined): string | null {
  if (!labels || typeof labels !== 'object' || Array.isArray(labels)) return null;
  if (
    !(['trusted', 'untrusted'] as unknown[]).includes(labels.integrity) ||
    !(['public', 'private', 'secret'] as unknown[]).includes(labels.confidentiality)
  )
    return null;
  const sources = (Array.isArray(labels.sources) ? labels.sources : [])
    .filter(
      (source) =>
        source &&
        typeof source === 'object' &&
        typeof source.kind === 'string' &&
        typeof source.name === 'string' &&
        typeof source.id === 'string',
    )
    .slice(0, 20)
    .map((source) => ({
      kind: source.kind.slice(0, 60),
      id: source.id.slice(0, 200),
      name: source.name.slice(0, 120),
      at: Number.isFinite(source.at) ? source.at : null,
      ...(typeof source.url === 'string' &&
      /^https:\/\//.test(source.url) &&
      source.url.length <= 2048
        ? { url: source.url }
        : {}),
    }));
  return JSON.stringify({
    integrity: labels.integrity,
    confidentiality: labels.confidentiality,
    sources,
  });
}
export type JobForModel = Omit<Job, JobPolicyState> & {
  plain?: { sentence: string; step: string | null };
};
export function jobForModel(job: Job | null | undefined): JobForModel | null | undefined {
  if (!job || typeof job !== 'object') return job;
  const {
    untrusted,
    unattended,
    labels,
    capabilityId,
    workItem,
    direct: _direct,
    ...visible
  } = job;
  if (!isReasonCode(visible.reasonCode)) return visible;
  return {
    ...visible,
    plain: {
      sentence: plainReason(visible.reasonCode),
      step: reasonStep(visible.reasonCode)?.text ?? null,
    },
  };
}
