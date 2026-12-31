import type {
  DateInfo,
  ConversationGoals,
  ProvenanceSource,
  RecentWork,
  SentFile,
  WorkspaceState,
} from '@/data';
import type {
  MessageTarget,
  MessageQuote,
  PanelClientArtifact,
} from '../../../contracts/generated/api-types.generated.ts';
import type { StepState } from './work';
import type { EntryId } from './message-actions';
import type { MediaSignatures } from './reply-media';
import type { SearchSourceRow, SearchView } from './web-search';
import type { HtmlCardData } from './html-cards';
import type { PageCallData } from './page-calls';
import type { HowDetail } from './how-detail';

export type Step = {
  id: string;
  name: string;
  label: string;
  status: StepState;
  args: unknown;
  output: string;
  images: { data: string; mimeType: string }[];
  childChatId: string | null;
  exchange?: {
    bot: string | null;
    request: string | null;
    reply: string | null;
    chatId: string | null;
    taskId: string | null;
    failed: boolean;
    settled: boolean;
  };
  note: string | null;
  saved?: { id: string; title: string };
  limitReached: boolean;
  search: (SearchView & { chip: string | null }) | null;
};
export type SetupMode = 'full' | 'compact' | 'waiting';
export type CardRef =
  | { kind: 'setup'; mode: SetupMode }
  | { kind: 'approval'; id: string }
  | { kind: 'policy'; id: string }
  | { kind: 'preference'; id: number }
  | { kind: 'intent'; id: string }
  | { kind: 'setting'; id: string }
  | { kind: 'credential'; id: string }
  | { kind: 'skill'; id: string }
  | { kind: 'constraint'; id: string }
  | { kind: 'schedule'; id: string }
  | { kind: 'scheduleChange'; id: string }
  | { kind: 'reminder'; id: string }
  | { kind: 'aboutYou'; id: string };

export type Row =
  | { kind: 'day'; key: string; label: string; zone: string }
  | { kind: 'new-messages'; key: 'new-messages' }
  | {
      kind: 'user';
      key: string;
      text: string;
      date: DateInfo | null;
      entryId?: EntryId | null;
      superseded?: boolean;
      edited?: boolean;
      anchor?: string;
      messageTarget?: MessageTarget;
      replyTo?: MessageQuote;
      files?: readonly SentFile[];
    }
  | {
      kind: 'notification';
      key: string;
      label: string;
      text: string;
      anchor?: string;
      record?: true;
    }
  | { kind: 'goal-notice'; key: string; workItemId: string; text: string; anchor?: string }
  | { kind: 'stop-notice'; key: string; text: string; anchor: string }
  | {
      kind: 'bot';
      key: string;
      text: string;
      date: DateInfo | null;
      receivedId: number | null;
      runStart: boolean;
      wake?: true;
      entryId?: EntryId | null;
      superseded?: boolean;
      media?: MediaSignatures;
      favicons?: MediaSignatures;
      provenance?: ProvenanceSource[];
      anchor?: string;
      callSummaryId?: string;
      runId?: string | null;
      model?: { provider: string; id: string } | null;
      messageTarget?: MessageTarget;
    }
  | {
      kind: 'failure';
      key: string;
      text: string;
      date: DateInfo | null;
      receivedId: number | null;
      failure: { kind: string; text: string } | null;
      latest: boolean;
      ended: boolean;
      recovering: boolean;
    }
  | { kind: 'stopped'; key: string; latest: boolean; cut?: 'interrupted' | 'expired'; alone?: true }
  | { kind: 'steps'; key: string; steps: Step[]; finished: boolean }
  | { kind: 'recent-work'; key: string; brief: RecentWork }
  | { kind: 'goals'; key: string; goals: ConversationGoals }
  | { kind: 'queued-user'; key: string; text: string; replyTo?: MessageQuote }
  | { kind: 'live'; key: 'live'; text: string }
  | { kind: 'card'; key: string; card: CardRef; more?: number }
  | { kind: 'cost'; key: string; runIds: string[]; text: string }
  | { kind: 'sources'; key: string; sources: SearchSourceRow[] }
  | ({ kind: 'html'; key: string; callId: string; entryId: EntryId } & HtmlCardData)
  | ({ kind: 'page'; key: string } & PageCallData)
  | { kind: 'file'; key: string; file: PanelClientArtifact }
  | { kind: 'work'; key: string; detail: HowDetail; summary: string; working: boolean }
  | { kind: 'search-setup'; key: string; resumable?: boolean }
  | { kind: 'bot-talk'; key: string; exchanges: BotExchange[] }
  | { kind: 'helper-asked'; key: string; helper: HelperAsked };

export type HelperAsked = WorkspaceState['helperRuns'][number];

export type BotExchange = {
  id: string;
  bot: { id: string; name: string } | null;
  chatId: string | null;
  request: string | null;
  reply: string | null;
  count: number;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'sent';
};

export const STOPPED_BEFORE_FINISHED = 'Stopped before it finished';
