import type { Timestamp } from './job-records.ts';
import type { ReportedContainment } from './worker-protocol.ts';
import type { LocalSkills } from '../../workers/protocol/skill-inventory.ts';
import {
  sanitizeCodingHarnesses,
  sanitizeEnginesInventory,
  sanitizeT3CodeInventory,
} from '../../workers/protocol/coding-harnesses.ts';
import type {
  CodingHarnessesInventory,
  EngineInventoryEntry,
  T3CodeInventory,
} from '../../workers/protocol/coding-harnesses.ts';

export type { CodingHarnessesInventory, EngineInventoryEntry, T3CodeInventory };
export { sanitizeCodingHarnesses, sanitizeEnginesInventory };

export type Containment =
  | { contained: true; form: 'no_network' | 'guard'; proxy: boolean; checkedAt: Timestamp }
  | { contained: false; reason: string; proxy: boolean; checkedAt: Timestamp };
export type BoundaryCheck = {
  directSocket: 'open' | 'blocked' | 'unknown';
  checkedAt: Timestamp;
};
export type WorkerInventory = {
  capabilities?: string[];
  platform?: string;
  installed?: string[];
  localSkills?: LocalSkills;
  containment?: Containment;
  boundary?: BoundaryCheck;
  connectors?: Record<string, { accounts: string[] }>;
  t3Code?: T3CodeInventory;
  codingHarnesses?: CodingHarnessesInventory;
  engines?: Record<string, EngineInventoryEntry>;
  slots?: number;
  resources: { freeMemory: number; totalMemory: number; cpuLoad: number };
};
export type WorkerRow = {
  id: string;
  name: string;
  capabilities: string;
  bots: string;
  inventory: string;
  seen: Timestamp;
  revoked: number;
};
export type EnrollmentRow = {
  hash: string;
  capabilities: string;
  bots: string;
  expires: Timestamp;
};
export type FileGrant = { botId: string; workspaceId: string; action: string };
export type SessionRow = {
  chatId: string;
  engine: string;
  workspaceId: string;
  workerId: string;
  nativeId: string;
  model: string | null;
};
export type WorkerRecord = Omit<WorkerRow, 'capabilities' | 'bots' | 'inventory'> & {
  capabilities: string[];
  botIds: string[];
  bots: undefined;
  inventory: WorkerInventory;
  access: string;
  account: string;
  generalExecution: boolean;
  fileGrants: FileGrant[];
  online: boolean;
  activeJobs: number;
};

const CONTAINMENT_REASONS: ReadonlySet<string> = new Set([
  'guard_open',
  'guard_unprovable',
  'guard_probe_failed',
  'guard_stale',
]);
export const sanitizeContainment = (
  value: ReportedContainment | null | undefined,
): Containment | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const checkedAt =
    Number.isSafeInteger(value.checkedAt) && value.checkedAt > 0 ? value.checkedAt : 0;
  const proxy = value.proxy === true;
  if (value.contained === true)
    return {
      contained: true,
      form: value.form === 'no_network' ? 'no_network' : 'guard',
      proxy,
      checkedAt,
    };
  return {
    contained: false,
    reason: CONTAINMENT_REASONS.has(value.reason) ? value.reason : 'guard_probe_failed',
    proxy,
    checkedAt,
  };
};
const DIRECT_SOCKET: ReadonlySet<string> = new Set(['open', 'blocked']);
export const sanitizeBoundary = (value: unknown): BoundaryCheck | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { directSocket, checkedAt } = value as { directSocket?: unknown; checkedAt?: unknown };
  if (!Number.isSafeInteger(checkedAt) || (checkedAt as number) <= 0) return undefined;
  return {
    directSocket:
      typeof directSocket === 'string' && DIRECT_SOCKET.has(directSocket)
        ? (directSocket as 'open' | 'blocked')
        : 'unknown',
    checkedAt: checkedAt as number,
  };
};
const INSTALLED_NAME = /^[a-zA-Z0-9_.-]{1,120}$/;
export const sanitizeInstalled = (value: unknown): string[] =>
  Array.isArray(value)
    ? [
        ...new Set(value.filter((item) => typeof item === 'string' && INSTALLED_NAME.test(item))),
      ].slice(0, 50)
    : [];
export const sanitizeT3Code = sanitizeT3CodeInventory;
export const enrollmentAdmits = <Entry extends { expires: Timestamp }>(
  entry: Entry | null | undefined,
  now: Timestamp,
): entry is Entry => !!entry && entry.expires > now;
export const workerAdmits = <Worker extends { revoked: unknown }>(
  worker: Worker | null | undefined,
): worker is Worker => !!worker && !worker.revoked;
