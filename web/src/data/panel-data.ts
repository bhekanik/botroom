import { PanelSnapshotClientSchema } from '../../../contracts/generated/client.generated.mjs';
export {
  ScheduleSchema,
  WatchSchema,
  WorkItemSchema,
  DreamJobSchema,
  DreamStateSchema,
  RuleRowSchema,
  PolicySchema,
  FileGrantSchema,
  ArtifactSchema,
  CloudJobSchema,
  CloudSchema,
  BotComputerSchema,
  JobDetailSchema,
  JobEventSchema,
  WorkerDetailSchema,
} from '../../../contracts/generated/client.generated.mjs';
export { KnowledgeNoteSchema as NoteSchema } from '../../../contracts/generated/client.generated.mjs';
import type {
  PanelClientSchedule,
  PanelClientWorkItem,
  PanelClientEnding,
  PanelClientDelivery,
  PanelClientDreamJob,
  PanelClientRuleRow,
  PanelClientFileGrant,
  PanelClientArtifact,
  PanelClientCloudJob,
  PanelClientCloud,
  PanelClientBotComputer,
  PanelClientJobDetail,
  PanelClientJobEvent,
  PanelClientSnapshot,
} from '../../../contracts/generated/api-types.generated.ts';
import type { WorkspaceState } from '@/data/schema';
import { describeSchedule, type SpecLike } from '@/data/schedule-spec';

export type Schedule = PanelClientSchedule;
export type WorkItem = PanelClientWorkItem;
export type Ending = PanelClientEnding;
export type Delivery = PanelClientDelivery;
export type DreamJob = PanelClientDreamJob;
export type RuleRow = PanelClientRuleRow;
export type FileGrant = PanelClientFileGrant;
export type Artifact = PanelClientArtifact;
export type Cloud = PanelClientCloud;
export type CloudJob = PanelClientCloudJob;
export type BotComputer = PanelClientBotComputer;
export type JobDetail = PanelClientJobDetail;
export type JobEvent = PanelClientJobEvent;
export type { KnowledgeNote as Note } from '../../../contracts/generated/api-types.generated.ts';
export type PanelSnapshot = {
  [
    Key in keyof PanelClientSnapshot as string extends Key
      ? never
      : number extends Key
        ? never
        : Key
  ]: Key extends 'botComputers' ? Map<string, PanelClientBotComputer> : PanelClientSnapshot[Key];
} & Record<string, unknown>;
export const PanelSnapshotSchema = {
  parse(input: unknown): PanelSnapshot {
    const value = PanelSnapshotClientSchema.parse(input);
    return {
      ...value,
      botComputers: new Map(value.botComputers.map((row) => [row.botId, row.computer])),
    };
  },
};

export function browserSandboxRefused(
  cloud:
    | { computers: { botId?: string | null; state: string; sandbox?: 'on' | 'refused' | null }[] }
    | null
    | undefined,
  botId: string,
): boolean {
  return !!cloud?.computers.some(
    (c) => c.botId === botId && c.state === 'running' && c.sandbox === 'refused',
  );
}
type ComputerRow = Cloud['computers'][number];
export function stillOf(
  cloud: Cloud | null | undefined,
  botId: string,
): { computer: ComputerRow; line: string | null; version: number | null; waiting: boolean } | null {
  const mine = (cloud?.computers ?? [])
    .filter((c) => c.botId === botId && c.still)
    .sort((a, b) => (b.lastActivity ?? 0) - (a.lastActivity ?? 0));
  const computer = mine.find((c) => c.still!.version !== null) ?? mine[0];
  return computer
    ? {
        computer,
        line: computer.still!.line,
        version: computer.still!.version,
        waiting: computer.still!.waiting,
      }
    : null;
}
const parsed = new WeakMap<object, PanelSnapshot>();
export function panelSnapshot(state: WorkspaceState): PanelSnapshot {
  let value = parsed.get(state);
  if (!value) {
    value = PanelSnapshotSchema.parse(state);
    parsed.set(state, value);
  }
  return value;
}

export const TERMINAL_JOB = ['completed', 'failed', 'cancelled', 'needs_review'];
export const TERMINAL_CLOUD = ['completed', 'failed', 'cancelled', 'needs_review'];

export function scheduleDescription(spec: SpecLike, workspaceZone: string | null = null): string {
  return describeSchedule(spec, workspaceZone);
}

export function preferenceRevision(state: WorkspaceState, key: string): number | undefined {
  if (!state.view && !state.preferenceAudit.length) return undefined;
  return state.preferenceAudit
    .filter((row) => row.setting === key)
    .reduce((max, row) => Math.max(max, row.id), 0);
}

export function hasAvailableComputerHost(
  workers: readonly { online: boolean; revoked: boolean }[],
  cloud:
    | { enabled: boolean; persistent?: boolean; computers: readonly unknown[] }
    | null
    | undefined,
): boolean {
  if (workers.some((worker) => worker.online && !worker.revoked)) return true;
  if (!cloud?.enabled) return false;
  if (cloud.persistent) return cloud.computers.length > 0;
  return true;
}

export function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
