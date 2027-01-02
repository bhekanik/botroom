import type { EgressRoute, EgressToken } from '../computer-egress.ts';
import type { ActionInput, BrowseOp } from '../protocol/computer-actions.ts';
import type { BrowseOutcome } from '../protocol/computer-browse.ts';

export type ComputerHostEgressConfig = {
  enabled: true;
  image: string;
  externalNetwork: string;
  maxHosts: number;
};
export type ComputerHostConfig = {
  enabled: true;
  image: string;
  memory: string;
  cpus: number;
  network: 'isolated' | 'none';
  maxRunning: number;
  pauseMode: 'auto' | 'pause' | 'stop';
  homeSizeMb: number;
  podman: string;
  egress: ComputerHostEgressConfig | null;
};
export type ComputerHostEgressSettings = {
  enabled?: unknown;
  image?: unknown;
  externalNetwork?: unknown;
  maxHosts?: unknown;
};
export type ComputerHostSettings = {
  enabled?: unknown;
  image?: unknown;
  memory?: unknown;
  cpus?: unknown;
  podman?: unknown;
  network?: unknown;
  maxRunning?: unknown;
  pauseMode?: unknown;
  homeSizeMb?: unknown;
  egress?: ComputerHostEgressSettings | null;
};
export type ComputerHostOptions = {
  stateDir: string;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  platform?: string;
  systemdRun?: string;
  guardUnits?: () => GuardUnits | Promise<GuardUnits>;
  isolatedNetwork?: string;
  log?: { error(line: string): void };
};
export type RunOptions = {
  deadline?: number;
  maxBytes?: number;
  combine?: boolean;
  limitMs?: number;
  input?: string | Buffer;
  env?: Record<string, string>;
};
export type RunResult = {
  code: number | null;
  stdout: Buffer;
  stderr: string;
  overflow: boolean;
  timedOut: boolean;
};
export interface PodmanHost {
  config: Pick<ComputerHostConfig, 'image' | 'network' | 'egress'>;
  isolatedNetwork?: string;
  run(args: string[], options?: RunOptions): Promise<RunResult>;
  json(text: string): unknown;
}
export type LabelRecord = Record<string, unknown>;
export type ComputerLabels = {
  botroomWorkspace: string;
  botroomComputer: string;
  botroomOperation: string;
  botroomRole: string;
  botroomProfile?: string;
};
export type ComputerIdentity = Record<string, string>;
export type PodmanInfo = {
  host?: {
    cgroupManager?: unknown;
    cgroupVersion?: unknown;
    serviceIsRemote?: unknown;
    security?: { rootless?: unknown };
  };
} | null;
export type PodmanHostConfig = {
  Privileged?: unknown;
  CapAdd?: unknown[];
  PidMode?: unknown;
  IpcMode?: unknown;
  NetworkMode?: unknown;
  Binds?: unknown[];
  Memory?: unknown;
  PidsLimit?: unknown;
  NanoCpus?: unknown;
  CpuQuota?: unknown;
  CpuPeriod?: unknown;
};
export type PodmanContainer = {
  Id: string;
  Image?: unknown;
  State?: { Status?: unknown; StartedAt?: unknown };
  Config?: { Labels?: LabelRecord; Env?: unknown[] };
  NetworkSettings?: { Networks?: Record<string, { IPAddress?: unknown }> };
  HostConfig?: PodmanHostConfig;
  EffectiveCaps?: unknown[] | null;
  Mounts?: ({ Type?: unknown; Source?: unknown } | null)[];
};
export type LabelledContainer = PodmanContainer & { Config: { Labels: LabelRecord } };
export type RecreatableContainer = PodmanContainer & {
  Config: { Labels: LabelRecord & { botroomHome: string } };
};
export type PodmanImage = {
  Id?: unknown;
  Labels?: LabelRecord | null;
  Config?: { Labels?: LabelRecord | null };
};
export type SnapshotImage = { id: string; labels: LabelRecord };
export type ProviderInfo = {
  id: string;
  state: string;
  labels: ComputerIdentity;
  startedAt?: number;
  home?: string;
};
export type HostCapacity = {
  running: number;
  maxRunning: number;
  memoryTotalMb: number;
  memoryFreeMb: number;
  cpus: number;
  load1: number;
};
export type SandboxReport = { sandbox?: string; sandboxMessage?: string; boot?: number };
export type LargestFile = { path: string; bytes: number };
export type BaselineEntry = { startedAt: string; lines: string };
export type BrowserRestarts = { count: number; agoMs: number[] };
export type DeadlineEntry = { workspace: string; at: number };
export type DeadlineStep =
  | { action: 'stop' }
  | { action: 'wait'; ms: number }
  | { action: 'pause' };
export type UnitState = { state: string | undefined; since: number };
export type GuardUnits = { guard: UnitState; slice: UnitState };
export type PauseMode = 'pause' | 'stop';
export type HostFault = { code?: unknown; definitive?: unknown };
export type StartAttempt = {
  workspace: string;
  operation?: string;
  image?: string;
  deadline: number;
};
export type ComputerRoute = EgressRoute & {
  home: string;
  workspace: string;
  tokens?: EgressToken[];
  recreate?: true;
};
export type ShellResult = { exitCode: number | null; output: string; truncatedAtBytes: number };
export type ActResult =
  | { mimeType: string; data: string }
  | { ok: boolean }
  | BrowseOutcome
  | { ok: false; op: BrowseOp; error: unknown }
  | ShellResult;

export type EgressArgs = {
  egress?: unknown;
  egressHome?: unknown;
  tokens?: unknown;
  grants?: unknown;
  browserToken?: unknown;
};
export type IdArgs = { id?: unknown };
export type PersonArgs = { person?: unknown };
export type CreateArgs = EgressArgs &
  PersonArgs & {
    labels?: LabelRecord | null;
    timeoutMs?: unknown;
    checkpointId?: unknown;
    home?: unknown;
    timezone?: unknown;
  };
export type ResumeArgs = EgressArgs &
  PersonArgs &
  IdArgs & { timeoutMs?: unknown; timezone?: unknown; home?: unknown };
export type PauseArgs = IdArgs & { workspace?: unknown };
export type ActArgs = EgressArgs &
  PersonArgs &
  IdArgs & {
    action?: ActionInput;
    token?: unknown;
    given?: unknown;
    publicWeb?: unknown;
    publicBrowsing?: unknown;
  };
export type PerformArgs = Omit<ActArgs, 'publicBrowsing'> & { publicBrowsing: boolean };
export type ReadFileArgs = IdArgs & { path?: unknown };
export type PlaceFileArgs = EgressArgs &
  IdArgs & { data?: unknown; bytes?: unknown; hash?: unknown; name?: unknown };
export type SnapshotArgs = IdArgs & { name?: unknown };
export type ListSnapshotsArgs = { name?: unknown; sourceId?: unknown };
export type RemoveHomeArgs = { home?: unknown; ids?: unknown };
export type ViewRequestArgs = { path?: unknown; ticket?: unknown; mode?: unknown };
export type ComputerArgs = CreateArgs &
  ResumeArgs &
  PauseArgs &
  ActArgs &
  ReadFileArgs &
  PlaceFileArgs &
  SnapshotArgs &
  ListSnapshotsArgs &
  RemoveHomeArgs &
  ViewRequestArgs;
export type ComputerRequest = {
  type?: unknown;
  id?: unknown;
  op?: unknown;
  args?: ComputerArgs;
  timeoutMs?: unknown;
  input?: unknown;
};
