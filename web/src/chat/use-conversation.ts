import { useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { useWorkspace, type WorkspaceValue } from '@/workspace-context';
import { useFreshKeys } from '@/decision-cards';
import { useLive } from '@/live';
import { sendFeedback, sendingInto } from './send-feedback';
import { useSetupContinuation } from './use-setup-continuation';
import { useMessageReveal } from './use-message-reveal';
import { useRequestAcknowledgement } from './RequestAcknowledgement';
import { usePresence } from './use-presence';
import { type TranscriptHandle } from './TranscriptList';
import { useEntryLanding } from './entry-landing';
import { useSentText } from './use-sent-text';
import { useConversationReceipts } from './use-conversation-receipts';
import { useUnreadVisit } from './use-unread-visit';
import { useEarlierUnread } from './use-earlier-unread';
import { useReadAll } from './use-read-all';
import { useConversationRows } from './use-conversation-rows';
import { useRowJumps } from './use-row-jumps';
import { useFailureSeen } from './use-failure-seen';
import { useTranscriptScroll } from './use-transcript-scroll';
import { useCardLanding } from './use-card-landing';
import { useLiveAsk } from './use-live-ask';
import { useRetryStatus } from './use-retry-status';

const grantTargetOf = ({ grant, card }: WorkspaceValue) =>
  grant === 'open' && card?.startsWith('policy-') ? card : undefined;

export function useConversation() {
  const ws = useWorkspace();
  const { state, bot, chat, chatId, loadingChat, error, sending, card, settled, refresh } = ws;
  const openChat = chatId ?? null;
  const at = useSearch({ strict: false, select: (search) => search.at });
  const scroller = useRef<HTMLDivElement>(null);
  const context = state.attention?.context ?? '';
  usePresence(chatId, settled ? context : '');

  const visit = useUnreadVisit({ state, chatId, loadingChat, context });
  const { anchor, anchorPending } = visit;
  const client = useQueryClient();
  const list = useRef<TranscriptHandle>(null);
  const ready = !loadingChat && !anchorPending && !!chat;

  useSetupContinuation(ws);
  const grantTarget = grantTargetOf(ws);
  const {
    rows,
    history,
    tail,
    exitKeys,
    exitStarts,
    exitClips,
    noteSettle,
    noteExitClip,
    finishExit,
    newest,
    replacements,
    howFor,
    hasConversation,
    hasEarlier,
  } = useConversationRows({ ws, anchor, grantTarget });
  const { showNewer, showFailure, failure } = useRowJumps({ history, list, scroller });
  const { failureSeen, checkFailureSeen } = useFailureSeen({ failure, scroller, placed: rows });
  const { status: connection, offline } = useLive();
  const frame = useRef<HTMLElement>(null);
  const { retryingStatus, retryStatus } = useRetryStatus(refresh);
  const freshCards = useFreshKeys(
    openChat,
    ready,
    tail.map((row) => row.key),
  );
  const {
    moved,
    markIntent,
    followCard,
    beginLanding,
    landOnDivider,
    trackScroll,
    restoreReadingLine,
    finishScroll,
    showLatest,
    jumpToLatest,
  } = useTranscriptScroll({
    scroller,
    list,
    rows,
    chatId,
    botId: bot?.id,
    loadingChat,
    anchor,
    anchorPending,
    sending,
    card,
    at,
  });
  const readAll = useReadAll({ state, chatId, context, refresh });
  const { earlierUnread, countEarlierUnread, jumpToEarlier } = useEarlierUnread({
    chatId: openChat,
    ready: ready && !card && !at,
    attention: visit.attention,
    visit,
    rows,
    list,
    scroller,
    moved,
    landOnDivider,
    readAll,
  });
  useCardLanding({ ws, grantTarget, anchorPending, rows, list, scroller, begin: beginLanding });
  const revealMessage = useMessageReveal({
    chatId: openChat,
    rows,
    list,
    scroller,
    begin: beginLanding,
  });
  useEntryLanding({
    at,
    chatId: openChat,
    ready: ready && settled,
    rows,
    list,
    scroller,
    begin: beginLanding,
  });
  const { showAsk, arrivalNotice } = useLiveAsk({
    ws,
    ready,
    scroller,
    placed: tail,
    begin: beginLanding,
  });
  const scheduleReceipts = useConversationReceipts({
    state,
    chatId,
    context,
    scroller,
    refresh,
    loadingChat,
    settled,
    rows,
    chat,
  });

  const { sentText, sentHeights } = useSentText(
    openChat,
    sendingInto(sending, bot?.id, chatId),
    rows,
    scroller,
  );
  const acknowledging = useRequestAcknowledgement(state, chatId, loadingChat || !!error);
  if (!bot) return null;
  const { pendingText, feedbackInput } = sendFeedback({
    ws,
    botId: bot.id,
    hasConversation,
    sentText,
  });

  return {
    howFor,
    context,
    chatId,
    rows,
    revealMessage,
    frame,
    bot,
    error,
    retryStatus,
    retryingStatus,
    scroller,
    trackScroll,
    restoreReadingLine,
    finishScroll,
    showLatest,
    jumpToLatest,
    scheduleReceipts,
    markIntent,
    beginLanding,
    pendingText,
    sentText,
    sentHeights,
    loadingChat,
    anchorPending,
    hasConversation,
    state,
    earlierUnread,
    countEarlierUnread,
    jumpToEarlier,
    hasEarlier,
    client,
    list,
    history,
    newest,
    replacements,
    showNewer,
    tail,
    exitKeys,
    exitStarts,
    exitClips,
    noteSettle,
    noteExitClip,
    finishExit,
    freshCards,
    followCard,
    acknowledging,
    feedbackInput,
    showFailure,
    failureSeen,
    checkFailureSeen,
    outOfDate: !!error && (!error.network || (connection === 'live' && !offline)),
    showAsk,
    arrivalNotice,
    sending,
    chat,
  };
}
