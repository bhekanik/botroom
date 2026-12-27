import type { Policy } from '../../policy/index.ts';
import type { Context } from '@earendil-works/chord/context';
import type { RunRow, Store } from '../../store/index.ts';
import type { ReminderRequests } from '../reminder-requests.ts';
import type { TranscriptEntry } from '../wake-runs.ts';
import type { ScriptRuns } from '../scripts/script-runs.ts';
import type { WorkItems } from '../work-items.ts';
import type { Automation } from './automation.ts';
import type { ScheduleRuns } from './schedule-runs.ts';

export type WriteSubmission = {
  id: unknown;
  abort(context: Context): Promise<unknown>;
  wait(context: Context): Promise<{ status: string; entry?: unknown }>;
};
export type TurnEntry = TranscriptEntry & {
  kind?: string;
  data?: { runId?: string; text?: unknown; at?: unknown } | null;
  model?: ModelSource[] | null;
};
type ModelSource = {
  role?: string;
  api?: unknown;
  provider?: unknown;
  model?: unknown;
  id?: unknown;
  content?: unknown;
  stopReason?: unknown;
  timestamp?: unknown;
};
export type ScheduleRunnerDeps = {
  store: Store;
  live: { touch(): void };
  constraints: { suppresses(kind: string, id: string): boolean };
  contextScope: (chatId: string) => string;
  policy: Pick<Policy, 'decide'>;
  workItems: Pick<WorkItems, 'outcomeFor'>;
  scheduleRuns: ScheduleRuns;
  stopEpochs: { get(chatId: string): number | undefined };
  preferences: { chatModel(chatId: string): { effective: unknown } };
  piStorage: {
    submissionByRequest(
      chatId: string,
      requestId: string,
      context: Context,
    ): Promise<{ id: unknown } | null | undefined>;
  };
  guardedModels: { getModel(provider: string, model: string): ModelSource | undefined };
  record: {
    reply(
      chatId: string,
      run: RunRow,
      reply: { text: string | null; piEntryId: string; origin: string },
    ): unknown;
  };
  startTaskChat: (botId: string, account: string, title: string) => Promise<{ id: string }>;
  submit: (
    chatId: string,
    content: string,
    requestId: string,
    parent: null,
    options: {
      source: string;
      account: string;
      model: { provider: string; model: string };
      labelsOf?: string;
      onAdmitted: (admitted: { kind: string; runId?: string | null }) => void;
    },
  ) => Promise<unknown>;
  monitor: (chatId: string) => Promise<{ entries?: TurnEntry[] | null }>;
  conversation: (
    chatId: string,
  ) => Promise<{ submit(request: object, context: Context): Promise<WriteSubmission> }>;
  assistantText: (entries: TurnEntry[]) => string;
  runFailure(runId: string): { kind: string } | null;
  onScheduleCall?: (input: {
    account: string;
    botId: string;
    botName: string;
    chatId: string;
    scheduleId: string;
    occurrenceId: string;
    reason: string;
  }) => Promise<unknown>;
  rehearsal?: boolean;
  readonly closing: boolean;
  readonly scripts: Pick<ScriptRuns, 'step'>;
  readonly automation: Automation;
  readonly reminderRequests: Pick<ReminderRequests, 'isOccurrence'>;
  readonly harness: {
    submission(id: unknown, context: Context): Promise<WriteSubmission | undefined>;
  };
};
