import type { LookupFunction } from 'node:net';
import type { ComputerHost } from '../computer-host.ts';
import type { GuardAnswer } from '../computer-guard.ts';
import type { DispatchedJob, Timestamp, WorkerMessage } from './messages.ts';
import type { RuntimeLease } from '../protocol/native-lease.ts';

export type StoredCredentials = { workerId: string; token: string; coordinatorUrl: string };
export type ActiveJob = {
  id: string;
  job: DispatchedJob;
  controller: AbortController;
  promise: Promise<void> | null;
  lease?: RuntimeLease;
};
export type PendingApproval = { resolve: (allow: boolean) => void; jobId: string };
export type CachedProbe = {
  expires: Timestamp;
  promise: Promise<unknown>;
  last?: { value: unknown };
};
export type GuardReport =
  | { contained?: unknown; checkedAt?: number; reason?: unknown }
  | null
  | undefined;
export type KeptGuardAnswer =
  | (Extract<GuardAnswer, { contained: true }> & { reason?: undefined })
  | (Extract<GuardAnswer, { contained: false }> & { form?: undefined });

export type CoordinatorSocket = {
  readyState: number;
  bufferedAmount: number;
  send(data: string, done: (error?: Error | null) => void): void;
  terminate(): void;
  close(code: number, reason: string): void;
  on(event: 'open', listener: () => void): unknown;
  on(event: 'ping', listener: () => void): unknown;
  on(event: 'message', listener: (data: { toString(): string }) => void): unknown;
  on(
    event: 'unexpected-response',
    listener: (request: unknown, response: { statusCode: number; resume(): unknown }) => void,
  ): unknown;
  on(event: 'error', listener: (error: unknown) => void): unknown;
  on(event: 'close', listener: (code: number) => void): unknown;
};
export type SocketConstructor = new (
  url: URL,
  options: {
    headers: Record<string, string>;
    maxPayload: number;
    handshakeTimeout: number;
    followRedirects: boolean;
    lookup?: LookupFunction;
  },
) => CoordinatorSocket;
export type EnrollFetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
    redirect: 'error';
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
export type WorkerAgentOptions = {
  send?: (message: WorkerMessage) => void;
  WebSocketImpl?: SocketConstructor;
  fetchImpl?: EnrollFetch;
  shellBinary?: () => string;
  guard?: (host: ComputerHost) => GuardReport | Promise<GuardReport>;
  log?: { log(line: string): void; error(line: string): void };
  coordinatorSilenceMs?: number;
};
