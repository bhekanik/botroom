import type { ComputerAction, HomeDelete, SkippedHost } from './records.ts';
import type { StillFrame } from './stills.ts';
import type { WorkerHostProvider } from './worker-host.ts';

export type ProviderInfo = {
  id: string;
  state: string;
  labels: Record<string, string>;
  hostId?: string;
  startedAt?: number | undefined;
  home?: string;
  imageRecreated?: boolean;
  freshHome?: boolean;
};
export type ViewAsset = { status: number; contentType: string; body: Buffer };
export type ViewMode = 'watch' | 'control';
export type ProviderReady = {
  ready?: boolean;
  sandbox?: unknown;
  sandboxMessage?: unknown;
  boot?: unknown;
};
export type Placement = { hostId: string; skipped?: SkippedHost[] };
export type EgressBoundary = {
  publicWeb?: boolean;
  publicBrowsing?: boolean;
  grantsOnly?: boolean;
  browserDoor?: boolean;
};
export type EgressToken = {
  hash: string;
  jobId: string;
  kind: 'command' | 'browser';
  botId: string | null;
  account: string;
  expiresAt: number;
  given?: string[];
  publicBrowsing?: boolean;
  publicWeb?: boolean;
  range: { cidr: string; expiresAt: number } | null;
};
export type EgressOptions = {
  publicWeb?: boolean;
  publicBrowsing?: boolean;
  tokens: EgressToken[];
  grants: Record<string, unknown>;
  given: string[];
  token: string | null;
  browserToken: string | null;
};
export type ProviderCallOptions = Partial<EgressOptions> & {
  deadline?: number;
  egress?: string[];
  botId?: string | null;
  jobId?: string | null;
  person?: boolean;
  assertCurrent?: () => void;
};
export type ProviderStartOptions = ProviderCallOptions & {
  operationId?: string;
  labels?: Record<string, string | undefined>;
  timeoutMs: number | null;
  checkpointId?: string | null;
  hostId?: string | null;
  home?: string | null;
  egressHome?: string | null;
};
export type ActResult = {
  ok?: unknown;
  frame?: StillFrame | null;
  restarted?: number[] | null;
} & Record<string, unknown>;
export type ComputerProvider = {
  onEgressDenied?: WorkerHostProvider['onEgressDenied'];
  persistentComputers?: boolean;
  concurrency?: number;
  billing?: { source: string; microsPerSecond: number } | null;
  configured?(): boolean;
  hosts?(): { inventory: { capabilities: string[] } }[];
  bindWorkspace?(workspaceId: string): void;
  place?(options: { deadline?: number; persistent?: boolean }): Promise<Placement>;
  egressBoundary?(id: string | null): EgressBoundary | null;
  runsPersonShell?(id: string | null): boolean;
  supportsPersistent?(id: string | null): boolean;
  startsPersonDesktop?(workerId: string): boolean;
  movesHome?(workerId: string): boolean;
  containsTakeover?(id: string | null): boolean;
  contain?(id: string | null, options?: { deadline?: number }): Promise<void>;
  viewHost?(id: string | null, mode: ViewMode): string | null;
  viewAsset?(id: string | null, mode: ViewMode, path: string): Promise<ViewAsset>;
  viewOpen?(id: string | null, mode: ViewMode, ticket: string): Promise<void>;
  create(options: ProviderStartOptions): Promise<ProviderInfo | null>;
  resume(id: string | null, options: ProviderStartOptions): Promise<ProviderInfo | null>;
  refreshEgress?(id: string | null, options: ProviderCallOptions): Promise<unknown>;
  setTimeout(
    id: string | null,
    timeoutMs: number | null,
    options?: { deadline?: number },
  ): Promise<void>;
  validate(id: string | null, options: { deadline: number }): Promise<ProviderReady>;
  pause(id: string | null, options?: { deadline?: number }): Promise<void>;
  inspect(id: string | null): Promise<ProviderInfo | null>;
  list(options: { labels: Record<string, string> }): Promise<ProviderInfo[]>;
  snapshot(
    id: string | null,
    options: { operationId: string; name: string; deadline: number },
  ): Promise<{ id: unknown }>;
  listSnapshots(options: {
    sourceId: string | null;
    name: string;
  }): Promise<{ id: string; name?: unknown }[]>;
  readFile?(id: string | null, path: unknown, options: ProviderCallOptions): Promise<unknown>;
  placeFile?(id: string | null, file: unknown, options: ProviderCallOptions): Promise<unknown>;
  removeHome?(entry: HomeDelete): Promise<void>;
  act(id: string | null, action: ComputerAction, options: ProviderCallOptions): Promise<ActResult>;
  close?(): void | Promise<void>;
};
export type ProviderFileTransfer = NonNullable<ComputerProvider['readFile']>;
export type ProviderRefresh = NonNullable<ComputerProvider['refreshEgress']>;
export type ProviderPlace = NonNullable<ComputerProvider['place']>;
export type ProviderRemoveHome = NonNullable<ComputerProvider['removeHome']>;
