import { ConversationRefusal, filterAttention } from '../application/index.ts';
import {
  annotateJournal,
  annotateLinks,
  annotateQuietReplies,
  annotateScriptlessCards,
  journalCursor,
  parseTranscriptQuery,
  sliceTranscript,
  withoutSystemPrompt,
} from '../conversation/index.ts';
import type { PiEntry } from '../conversation/index.ts';
import { threadsByChat } from '../store/index.ts';
import { annotateFailures } from '../models/index.ts';
import { returnedMediaUrls } from '../tools/index.ts';
import { replyTrust } from '../trust/index.ts';
import type { Privacy } from '../access/index.ts';
import type { HttpRuntime, ReplyTrust, TrustEntries } from './http-runtime.ts';

export function createWorkspaceReads(runtime: HttpRuntime, privacy: Privacy) {
  const trustOf = (all: readonly PiEntry[] | null | undefined) =>
    replyTrust(all as TrustEntries, {
      readOutside: (runId) => runtime.store.runReadOutside(runId),
      urlsOf: returnedMediaUrls,
    });
  const withMedia = (entries: PiEntry[], all: PiEntry[] | undefined) => {
    const trust = trustOf(all);
    const carded = withProvenance(
      annotateScriptlessCards(withoutSystemPrompt(entries), trust),
      all,
      trust,
    );
    return runtime.media ? runtime.media.annotate<PiEntry>(carded, trust) : carded;
  };
  const withProvenance = (entries: PiEntry[], all: PiEntry[] | undefined, trust: ReplyTrust) => {
    const replies = new Map();
    for (const entry of Array.isArray(all) ? all : []) {
      const run = trust.run(entry);
      if (run && (entry.model ?? []).some((message) => message?.role === 'assistant'))
        replies.set(run, entry.id);
    }
    const labels = new Map();
    return entries.map((entry) => {
      const run = trust.run(entry);
      if (!run || replies.get(run) !== entry.id) return entry;
      if (!labels.has(run)) labels.set(run, runtime.store.runLabels(run));
      const sources = labels.get(run)?.sources ?? [];
      return sources.length ? { ...entry, provenance: sources } : entry;
    });
  };
  async function readTranscriptPage(params: URLSearchParams) {
    if (params.has('journal')) {
      const [chatId, journalId] = [params.get('chat') as string, params.get('journal') as string];
      const cursor = runtime.citations.original(chatId, journalId)
        ? journalCursor(runtime.store, chatId, journalId)
        : null;
      if (!cursor)
        throw new ConversationRefusal(runtime.citations.missing(chatId, journalId).message, 404);
      params = new URLSearchParams({ chat: chatId, ...cursor });
    }
    const query = parseTranscriptQuery(params);
    const view = await runtime.transcript(query.chat);
    const page = sliceTranscript(view.entries ?? [], query);
    page.entries = withMedia(
      annotateQuietReplies(
        annotateLinks(
          annotateJournal(
            runtime.store,
            query.chat,
            annotateFailures(page.entries as Parameters<typeof annotateFailures>[0]) as PiEntry[],
          ),
          runtime.resultLinks?.removals(query.chat),
        ),
        runtime.quietCards(query.chat),
      ),
      view.entries,
    );
    const receipts = runtime.attention.forEntries(query.chat, page.entries);
    return query.mode === 'tail' || query.mode === 'after'
      ? { ...page, receipts, docs: view.docs ?? {} }
      : { ...page, receipts };
  }
  const accountAttention = async (
    account: string,
    accountId: string,
    selected: string | null,
    windowFirst: unknown = null,
  ) => {
    const threads = privacy ? threadsByChat(runtime.store.db) : null;
    const visibleChats = privacy
      ? new Set(
          [...privacy.visible(account).chats].filter(
            (id) => !['task', 'helper'].includes(threads?.get(id)?.kind as string),
          ),
        )
      : null;
    const attention = await runtime.attention.snapshot(accountId, selected, {
      windowFirst,
      visibleChats,
      account,
    });
    const otherCredential = (target: string | undefined) =>
      !!runtime.credentialRequests &&
      !!target?.startsWith('credential-') &&
      runtime.credentialRequests.accountOf(target.slice('credential-'.length)) !== account;
    const otherComputer = (target: string | undefined) => {
      if (!target?.startsWith('computer-') || !runtime.cloud) return false;
      const jobId = target.slice('computer-'.length);
      const binding = runtime.store.db
        .prepare('SELECT botId FROM cloud_bindings WHERE id=?')
        .get(jobId) as { botId: string } | undefined;
      if (!binding) return true;
      return (runtime.cloud.ownerOf(binding.botId) ?? 'owner') !== account;
    };
    const filtered = privacy
      ? filterAttention(
          attention,
          privacy,
          account,
          runtime,
          (item) =>
            runtime.skillProposals?.hiddenFrom(item, account) === true ||
            otherCredential(item.target) ||
            otherComputer(item.target),
        )
      : attention;
    return privacy
      ? filtered
      : {
          ...filtered,
          items: filtered.items.filter(
            (item) => !otherCredential(item.target) && !otherComputer(item.target),
          ),
        };
  };
  const chatAttention = async (
    account: string,
    accountId: string,
    selected: string,
    windowFirst: unknown = null,
  ) => {
    const kind = (
      runtime.store.db.prepare('SELECT kind FROM threads WHERE chatId=?').get(selected) as
        | { kind: string }
        | undefined
    )?.kind;
    if (kind === 'task' || kind === 'helper' || (privacy && !privacy.canSeeChat(account, selected)))
      return { received: [], unread: [] };
    return runtime.attention.chatSnapshot(accountId, selected, { windowFirst });
  };
  return { trustOf, withMedia, readTranscriptPage, accountAttention, chatAttention };
}
