import { isAbsolute } from 'node:path';
import type { EngineProgress, RuntimeLease } from '../protocol/native-lease.ts';

export type Engine = 'codex' | 'claude';
export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheRead: number;
  cacheWrite: number;
};
export type NativeDefinition = { binary: string };
export type NativeJob = {
  prompt: string;
  deadline: number;
  sessionId?: string;
  model?: string;
  writes?: boolean;
  fullAccess?: boolean;
};
export type NativeEventType =
  | 'session'
  | 'text_delta'
  | 'tool'
  | 'native_item'
  | 'approval_denied'
  | 'approval_unsupported';
export type NativeEventSink = (type: NativeEventType, payload: Record<string, unknown>) => void;
export type NativeApprovalRequest = {
  engine: Engine;
  kind: 'command' | 'file_change' | 'tool';
  nativeRequestId: string;
  sessionId: string;
  details: Record<string, unknown>;
};
export type RequestApproval = (request: NativeApprovalRequest) => unknown;
export type NativeRunOptions = {
  cwd?: string;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  onEvent?: NativeEventSink;
  onSession?: (sessionId: string) => void;
  requestApproval?: RequestApproval;
  onProgress?: (progress: EngineProgress) => void;
  lease?: RuntimeLease;
};
export type NativeRun = Required<Pick<NativeRunOptions, 'env' | 'onEvent' | 'onSession'>> &
  Pick<NativeRunOptions, 'cwd' | 'signal' | 'requestApproval' | 'onProgress' | 'lease'>;
export type NativeProbeOptions = { cwd?: string; deadline?: number; signal?: AbortSignal };
export type NativeProbe = { authenticated: boolean; models?: string[]; version?: string };
export type NativeResult = {
  engine: Engine;
  sessionId: string;
  output: string;
  truncated: boolean;
  exitCode: number | null;
  reason: string | null;
  failed: boolean;
  usage: TokenUsage | null;
  model: string | null;
  permissionDenials?: number;
  error?: string;
};
export type TransitionRule<Phase> = { readonly from: readonly Phase[]; readonly to?: Phase };
export type PhaseOf<Table> = {
  [Event in keyof Table]:
    | (Table[Event] extends { readonly from: readonly (infer From)[] } ? From : never)
    | (Table[Event] extends { readonly to: infer To } ? To : never);
}[keyof Table];

export const SUBSCRIPTIONS = new Set<string | undefined>([
  'plus',
  'pro',
  'max',
  'team',
  'business',
  'enterprise',
  'edu',
  'go',
]);
export const APPROVAL_LIMIT = 256 * 1024;
export const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
export const identifier = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 200 &&
  !/[\x00-\x1f]/.test(value);
export const filePath = (value: unknown): value is string =>
  typeof value === 'string' && isAbsolute(value) && !value.includes('\0');
export const optionalText = (value: unknown): value is string | null | undefined =>
  value == null || typeof value === 'string';
export const count: (value: unknown) => number = (value) =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : 0;
export const modelName: (value: unknown) => string | null = (value) =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,119}$/.test(value) ? value : null;
