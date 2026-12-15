import type { TOKEN_KINDS } from '../protocol/computer-egress.ts';

export type AddressBlock = readonly [address: string, bits: number];
export type TokenKind = (typeof TOKEN_KINDS)[number];
export type EgressToken = {
  hash: string;
  jobId: string;
  kind: TokenKind;
  botId: string | null;
  account: string;
  expiresAt: number;
  given?: string[];
  publicBrowsing?: boolean;
  publicWeb?: boolean;
  range?: { cidr: string; expiresAt: number } | null;
};
export type BoundToken = {
  hash: string;
  jobId: string;
  kind: TokenKind;
  botId: string | null;
  account: string;
  expiresAt: number;
  publicBrowsing?: boolean;
  publicWeb?: boolean;
  hosts: { host: string; capabilityId: string | null }[];
  range: { cidr: string; expiresAt: number } | null;
};
export type EgressState = { hosts: string[]; bound: BoundToken[] };
export type EgressDenial = { host: string; reason: string; at: number };
export type EgressCrossing = {
  id: string;
  jobId: string;
  kind: TokenKind;
  capabilityId: string | null;
  host: string;
  range: string | null;
  openedAt: number;
  closed: boolean;
  bytesOut: number | null;
  bytesIn: number | null;
};
export type EgressLogs = { denials: EgressDenial[]; crossings: EgressCrossing[] };
export type EgressFault = Error & Partial<EgressLogs>;
export type EgressRoute = {
  network: string;
  forwarder: string;
  proxyId: string;
  forwarderId: string;
};
export type EgressImage = {
  tag: string;
  hash: string;
  files: Record<'Containerfile' | 'proxy.cjs' | 'forwarder.cjs' | 'control.cjs', string>;
};
export type EgressConfig = { image: string; externalNetwork: string; maxHosts: number };
export type EgressRunOptions = {
  deadline?: number;
  maxBytes?: number;
  combine?: boolean;
  limitMs?: number;
  input?: string | Buffer;
  env?: Record<string, string>;
};
export type EgressRunResult = {
  code: number | null;
  stdout: Buffer;
  stderr: string;
  overflow: boolean;
  timedOut: boolean;
};
export type EgressContainer = {
  Id: string;
  Config?: { Labels?: { [label: string]: unknown } | null; Env?: unknown[] | null } | null;
  State?: { Status?: unknown } | null;
  NetworkSettings?: {
    Networks?: { [network: string]: { IPAddress?: unknown } | null | undefined } | null;
  } | null;
};
export interface EgressHost {
  config: { egress: EgressConfig | null };
  stateDir: string;
  egressImageTag: string | null;
  now(): number;
  run(args: string[], options?: EgressRunOptions): Promise<EgressRunResult>;
  podman(args: string[], options?: EgressRunOptions): Promise<string>;
  inspectContainers(ids: string[], deadline?: number): Promise<EgressContainer[]>;
  egressImage(deadline?: number): Promise<string>;
  logError?(line: string): void;
}
