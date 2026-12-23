import { createHash } from 'node:crypto';
import { DEFAULT_COMPACTION_POLICY } from '@earendil-works/pi-durable';
import { chooseTrigger, TRIGGERS } from '../prompt/context-budget.ts';
import { buildCheckpoint, contentText } from './compaction-checkpoint.ts';
import { piAuthored } from './compactions.ts';
import { writeSummary } from './compaction-summary.ts';
import { summaryFingerprint } from '../prompt/group-skill-privacy.ts';
import type { ChatRow, Store } from '../../store/index.ts';
import type { PiEntry, PiMessage, PiPart } from '../record/pi-entry.ts';
import type { CutTrigger } from '../prompt/context-budget.ts';
import type {
  CheckpointApproval,
  CheckpointConstraint,
  CheckpointWork,
} from './compaction-checkpoint.ts';
import type { Compactions } from './compactions.ts';
import type { SummaryQuality } from './compaction-summary.ts';

type RunSlice = { id: string };
type CompactionRequest = {
  reason: string;
  instructions?: string | null;
  entries: PiEntry[];
  messages: PiMessage[];
  firstKept: string | number;
};
type CompactionApi = { signal: AbortSignal; conversationId: string };
type ModelRef = { provider: string; model: string };
type SummaryReply = { stopReason: string; errorMessage?: string; content: PiPart[] };
type SummaryModels = {
  getModel(provider: string, model: string): unknown;
  streamSimple(
    model: unknown,
    context: { messages: PiMessage[] },
    options: { cacheRetention: 'none'; maxTokens: number; signal: AbortSignal },
  ): { result(): Promise<SummaryReply> };
};
type CoveredMessages = { messages: PiMessage[]; readableBy: unknown };
export type BeforeCompactDeps = {
  store: Pick<Store, 'chat' | 'bot' | 'run' | 'slicesOf' | 'db'>;
  privacy: { chatOwner(chatId: string): string | null | undefined };
  WORKSPACE_OWNER: string;
  workScope: (chatId: string, account: string) => unknown;
  workItems: { forChat(chatId: string, account: string): CheckpointWork[] };
  watches: { countFor(chatId: string, account: string): number };
  constraints: { forChat(chatId: string, account: string): CheckpointConstraint[] };
  compactions: Pick<Compactions, 'latestRecorded' | 'claim' | 'audited' | 'release'>;
  costs: {
    lastPrompt(chatId: string, since: number): { resource?: string | null } | null | undefined;
  };
  preferences: { chatModel(chatId: string): { effective?: ModelRef | null } };
  requestOf: (chatId: string) => { account: string } | null | undefined;
  metered: {
    utility(
      job: { account: string; chatId: string; botId: string },
      kind: 'compaction',
    ): SummaryModels;
  };
  clock: () => number;
  compactionOptions?: { reserveTokens?: number } | null;
  flushed?: (chatId: string) => unknown;
  audited?: (cut: { chatId: string; compactionId: string; quality: SummaryQuality }) => unknown;
  coveredMessages?: (chat: ChatRow, messages: PiMessage[]) => CoveredMessages;
};

export const CUT_TRIGGER_PREFIX = 'botroom-trigger:';

export const coversRunningRequest = (
  entries: readonly PiEntry[],
  slices: readonly RunSlice[],
): boolean => {
  const runIds = new Set<string | undefined>(slices.map((slice) => slice.id));
  return entries.some((entry) => runIds.has(entry?.data?.runId));
};

const REQUEST_CHARS = 4000;
const CARRIED_REQUEST = /<request_in_progress root="([^"]+)">\n([\s\S]*?)\n<\/request_in_progress>/;

export function carriedRequest({
  entries,
  readable,
  slices,
  rootRunId,
  previousSummary,
}: {
  entries: readonly PiEntry[];
  readable: readonly PiMessage[];
  slices: readonly RunSlice[];
  rootRunId: string;
  previousSummary?: string | null;
}): string | null {
  const previous = CARRIED_REQUEST.exec(previousSummary ?? '');
  const runIds = new Set<string | undefined>(slices.map((slice) => slice.id));
  const allowed = new Set(
    readable
      .filter((message) => message.role === 'user')
      .map((message) => contentText(message.content)),
  );
  const words = entries
    .filter(
      (entry) => runIds.has(entry?.data?.runId) && entry.data?.slice == null && !piAuthored(entry),
    )
    .flatMap((entry) =>
      (entry.model ?? [])
        .filter((message) => message.role === 'user')
        .map((message) => contentText(message.content)),
    )
    .filter((text) => text.trim() && allowed.has(text));
  const carried = [...(previous?.[1] === rootRunId ? [previous[2]!] : []), ...words].join('\n\n');
  return (
    carried
      .replaceAll('</request_in_progress', '&lt;/request_in_progress')
      .slice(0, REQUEST_CHARS) || null
  );
}

export function createBeforeCompact({
  store,
  privacy,
  WORKSPACE_OWNER,
  workScope,
  workItems,
  watches,
  constraints,
  compactions,
  costs,
  preferences,
  requestOf,
  metered,
  clock,
  compactionOptions,
  flushed = async () => {},
  audited = () => {},
  coveredMessages = (_chat, messages) => ({ messages, readableBy: null }),
}: BeforeCompactDeps): (
  compaction: CompactionRequest,
  api: CompactionApi,
  context?: unknown,
) => Promise<{ kind: 'decline' } | { kind: 'summary'; summary: string }> {
  return async (
    compaction: CompactionRequest,
    api: CompactionApi,
  ): Promise<{ kind: 'decline' } | { kind: 'summary'; summary: string }> => {
    api.signal.throwIfAborted();
    const chat = store.chat(api.conversationId);
    const bot = store.bot(chat.botId);
    const account = privacy.chatOwner(chat.id) ?? WORKSPACE_OWNER;
    const scope = workScope(chat.id, account);
    const asked =
      compaction.reason === 'manual' && compaction.instructions?.startsWith(CUT_TRIGGER_PREFIX)
        ? compaction.instructions.slice(CUT_TRIGGER_PREFIX.length)
        : null;
    const trigger = TRIGGERS.includes(asked as CutTrigger)
      ? (asked as CutTrigger)
      : chooseTrigger({
          overBudget: compaction.reason === 'threshold',
          overflow: compaction.reason === 'overflow',
          manual: compaction.reason === 'manual',
        });
    if (!trigger) return { kind: 'decline' };
    const running = store.run(chat.id);
    const slices = running ? store.slicesOf(running.rootRunId) : [];
    let carried: string | null = null;
    if (running && coversRunningRequest(compaction.entries, slices)) {
      if (compaction.reason !== 'overflow' || coversRunningRequest(compaction.entries, [running]))
        return { kind: 'decline' };
      carried = carriedRequest({
        entries: compaction.entries,
        readable: coveredMessages(chat, compaction.messages).messages,
        slices,
        rootRunId: running.rootRunId,
        previousSummary: compactions.latestRecorded(chat.id)?.summary,
      });
      if (!carried) return { kind: 'decline' };
    }
    await flushed(chat.id);
    api.signal.throwIfAborted();
    const openWork = scope ? workItems.forChat(chat.id, account) : [];
    const claimed = compactions.claim(chat.id, {
      reason: compaction.reason,
      entries: compaction.entries,
      firstKept: compaction.firstKept,
      pinned: {
        contract: ['botroom', 'autonomy', 'responsibility'],
        bot: { id: bot.id, name: bot.name },
        responsibilityHash: createHash('sha256')
          .update(bot.instructions)
          .digest('hex')
          .slice(0, 12),
        openWork: openWork.length,
        watches: scope ? watches.countFor(chat.id, account) : 0,
      },
    });
    if (!claimed) return { kind: 'decline' };
    try {
      const span = claimed.audit.coveredAt;
      const { messages: covered, readableBy } = coveredMessages(chat, compaction.messages);
      const checkpoint = buildCheckpoint({
        entries: compaction.entries,
        messages: covered,
        openWork,
        constraints: scope ? constraints.forChat(chat.id, account) : [],
        approvals: span
          ? (store.db
              .prepare(
                "SELECT id, status, json_extract(payload,'$.kind') AS kind FROM policy_cards WHERE chatId=? AND status IN ('approved','applied','denied') AND created BETWEEN ? AND ? ORDER BY created",
              )
              .all(chat.id, span.from, span.to) as CheckpointApproval[])
          : [],
      });
      const answered = costs.lastPrompt(chat.id, 0)?.resource;
      const model = answered?.includes('/')
        ? {
            provider: answered.slice(0, answered.indexOf('/')),
            model: answered.slice(answered.indexOf('/') + 1),
          }
        : preferences.chatModel(chat.id).effective;
      const requester = requestOf(chat.id);
      const summaryModels = requester
        ? metered.utility(
            { account: requester.account, chatId: chat.id, botId: chat.botId },
            'compaction',
          )
        : null;
      const complete = async (system: string, user: string) => {
        api.signal.throwIfAborted();
        const resolved = model && summaryModels?.getModel(model.provider, model.model);
        if (!resolved) throw new Error('no model for this conversation');
        const reply = await summaryModels!
          .streamSimple(
            resolved,
            {
              messages: [
                { role: 'system', content: system, timestamp: clock() },
                { role: 'user', content: [{ type: 'text', text: user }], timestamp: clock() },
              ],
            },
            {
              cacheRetention: 'none',
              maxTokens: Math.floor(
                0.8 * (compactionOptions?.reserveTokens ?? DEFAULT_COMPACTION_POLICY.reserveTokens),
              ),
              signal: AbortSignal.any([api.signal, AbortSignal.timeout(120_000)]),
            },
          )
          .result();
        if (reply.stopReason !== 'stop')
          throw new Error(reply.errorMessage || `the model stopped: ${reply.stopReason}`);
        return reply.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('\n');
      };
      const {
        summary: written,
        quality,
        reason,
      } = await writeSummary({ checkpoint, messages: covered, complete });
      const summary = carried
        ? `The person's request is still being worked on. Their own words:\n<request_in_progress root="${running!.rootRunId}">\n${carried}\n</request_in_progress>\n\n${written}`
        : written;
      api.signal.throwIfAborted();
      compactions.audited(claimed.id, {
        trigger,
        quality,
        reason,
        summaryText: { fingerprint: summaryFingerprint(summary), readableBy },
        checkpoint: {
          decisions: checkpoint.decisions.length,
          constraints: checkpoint.constraints.length,
          openWork: checkpoint.openWork.length,
          identifiers: checkpoint.identifiers.length,
        },
      });
      try {
        audited({ chatId: chat.id, compactionId: claimed.id, quality });
      } catch {}
      return { kind: 'summary', summary };
    } catch (error) {
      compactions.release(claimed.id);
      throw error;
    }
  };
}
