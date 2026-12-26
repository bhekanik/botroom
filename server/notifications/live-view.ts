import type { RunningToolEntry, TextRedactor } from '../bots/index.ts';
import type { Store } from '../store/index.ts';
import type { AttentionItem } from './attention.ts';
import type { StatusNarratorHook } from './live-status.ts';

type LivePart = { type?: unknown; text?: unknown; thinking?: unknown } | null | undefined;
type LiveDoc = { generation?: { message?: { content?: string | LivePart[] } } };
export type ViewValue =
  | { docs?: { 'pi.live'?: LiveDoc; 'pi.inbox'?: unknown }; entries?: { id?: unknown }[] }
  | null
  | undefined;
export type ConversationView = {
  value: ViewValue;
  subscribe(listener: (value: ViewValue) => void): () => void;
};
export type WatchedView = {
  view: ConversationView;
  mark: string;
  live: LiveDoc | undefined;
  inbox?: unknown;
  writing: boolean;
  heading: string | null;
  timer: NodeJS.Timeout | null;
  queued: boolean;
  unsubscribe: () => void;
};
type LiveJob = {
  id: string;
  chatId: string;
  status: string;
  reason?: unknown;
  created: number;
  input?: { kind?: string; engine?: string };
};
type LiveCloudJob = {
  id: string;
  chatId: string;
  status: string;
  sandbox?: unknown;
  still?: unknown;
  inUse?: boolean;
};
type LivePrivacy = {
  chatAudience(chatId: string): Iterable<string>;
  botAudience(botId: string): Iterable<string>;
  accounts(): Iterable<string>;
  visible(account: string): { bots: ReadonlySet<string>; chats: ReadonlySet<string> };
};
type RunFailure = { kind: string; provider: string | null };
export type LiveSources = {
  store: Pick<Store, 'db' | 'chats' | 'bots' | 'latestRun' | 'settings' | 'journalEntry'>;
  execution: {
    activeJobs(): LiveJob[];
    workers(): { id: string; online?: unknown; revoked?: unknown }[];
    job(jobId: string): { chatId?: string } | null | undefined;
  };
  cloud?: { liveJobs(): LiveCloudJob[] } | null;
  attention: {
    pending(): AttentionItem[];
    failureSeen(account: string, runId: string): boolean;
    index?(chatId: string, view: ViewValue, options: { settled: boolean }): number;
  };
  choices: (account: string) => { provider: string; id: string }[];
  paidReady?: () => boolean;
  customReady?: (account: string, provider: string, model: string) => boolean;
  tools: Iterable<[string, RunningToolEntry]>;
  runningTools?: ReadonlyMap<string, readonly RunningToolEntry[]> | null;
  statusNarrator?: StatusNarratorHook | null;
  redactForChat?: ((chatId: string) => TextRedactor | null | undefined) | null;
  privacy?: LivePrivacy | null;
  failures?: (runId: string) => RunFailure | null;
};

export const liveHasText = (view: ViewValue) => {
  const content = view?.docs?.['pi.live']?.generation?.message?.content;
  return (
    Array.isArray(content) &&
    content.some(
      (part) => part?.type === 'text' && typeof part.text === 'string' && part.text.length > 0,
    )
  );
};
export const transcriptMark = (view: ViewValue) => {
  const entries = view?.entries || [];
  return `${entries.length}:${String(entries.at(-1)?.id ?? '')}`;
};
