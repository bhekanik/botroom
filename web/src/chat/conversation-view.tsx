import { stateKey, composerKey, statusReason, type WorkspaceState } from '@/data';
import { activeSetupHere, loadEarlier, windowOf, canStopChat } from '@/transcript';
import { HowContext } from './how-context';
import { MessageInteractionScope, ReactionRecoveryNotice } from './message-interaction-context';
import { ChatHeader } from './ChatHeader';
import { Composer } from './Composer';
import { EmptyChat } from './EmptyChat';
import { GreetingQuickReplies } from './GreetingQuickReplies';
import { PendingUserMessage } from './MessageRows';
import { StatusLine } from './StatusLine';
import { BotComputerBar } from './BotComputerBar';
import { RequestAcknowledgement } from './RequestAcknowledgement';
import { RowView } from './RowView';
import { LoadEarlier } from './LoadEarlier';
import { TranscriptSkeleton } from './TranscriptSkeleton';
import { PlayerBarSlot, VoiceModeDriver } from '@/voice';
import { TranscriptList } from './TranscriptList';
import { CardMotion } from '@/decision-cards';
import type { useConversation } from './use-conversation';

const NEAR_BOTTOM = 120;

export function renderConversation({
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
  following,
  nearBottom,
  scheduleReceipts,
  markIntent,
  beginLanding,
  pendingText,
  sentText,
  loadingChat,
  anchorPending,
  hasConversation,
  state,
  earlierUnread,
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
  showAsk,
  arrivalNotice,
  sending,
  chat,
}: NonNullable<ReturnType<typeof useConversation>>) {
  return (
    <HowContext.Provider value={howFor}>
      <MessageInteractionScope
        key={JSON.stringify([context, chatId])}
        chatId={chatId ?? null}
        context={context}
        rows={rows}
        reveal={revealMessage}
      >
        <section
          ref={frame}
          aria-label={`Conversation with ${bot.name}`}
          className="chat-top-fade relative flex h-full min-h-0 flex-col"
        >
          <h1 className="sr-only">{bot.name}</h1>
          <ChatHeader />
          {error && !error.network && (
            <div role="alert" className="absolute inset-x-0 top-16 z-10 flex justify-center px-4">
              <p className="flex max-w-full items-center gap-2 rounded-full bg-accent py-1 pr-1 pl-3 text-sm text-foreground">
                <span className="min-w-0">Status unavailable. {statusReason(error)}</span>
                <button
                  type="button"
                  onClick={() => void retryStatus()}
                  disabled={retryingStatus}
                  className="h-6 shrink-0 rounded-full px-2 font-medium underline-offset-4 hover:bg-background/60 hover:underline disabled:opacity-60"
                >
                  {retryingStatus ? 'Trying…' : 'Try again'}
                </button>
              </p>
            </div>
          )}
          <div
            ref={scroller}
            onScroll={() => {
              const el = scroller.current!;
              const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
              if (gap <= 1) following.current = false;
              nearBottom.current = following.current || gap < NEAR_BOTTOM;
              scheduleReceipts();
            }}
            onWheel={markIntent}
            onTouchStart={markIntent}
            onPointerDown={markIntent}
            onFocus={(event) => {
              if (event.target !== event.currentTarget) beginLanding();
            }}
            onKeyDown={markIntent}
            id="transcript"
            data-transcript-chat-id={chatId ?? undefined}
            role="region"
            aria-label="Messages"
            tabIndex={0}
            className="scroll-quiet min-h-0 flex-1 overflow-y-auto focus-visible:outline-offset-[-2px]"
          >
            <div className="mx-auto flex min-h-full w-full max-w-[720px] flex-col px-4 pt-16 pb-4 sm:px-6">
              {pendingText ? (
                <PendingUserMessage text={pendingText} />
              ) : loadingChat || anchorPending ? (
                <TranscriptSkeleton />
              ) : (
                <>
                  {!hasConversation &&
                    !(chatId && activeSetupHere(state, chatId)) &&
                    !state.intentQuestions.some(
                      (question) => question.chatId === chatId && question.status === 'pending',
                    ) && <EmptyChat />}
                  {earlierUnread && (
                    <div className="flex justify-center pb-2">
                      <button
                        type="button"
                        data-earlier-unread
                        onClick={jumpToEarlier}
                        className="flex h-8 items-center rounded-full border border-input px-3 text-sm text-info transition-colors duration-[120ms] hover:bg-accent"
                      >
                        Earlier unread messages
                      </button>
                    </div>
                  )}
                  {hasEarlier && chatId && (
                    <LoadEarlier
                      key={chatId}
                      onLoad={async () => {
                        await loadEarlier(client, chatId);
                        const view = client.getQueryData<WorkspaceState>(stateKey(chatId))?.view;
                        const active = document.activeElement;
                        if (
                          view &&
                          !windowOf(view).hasEarlier &&
                          (!active ||
                            active === document.body ||
                            active.closest('[data-load-earlier]'))
                        )
                          scroller.current?.focus({ preventScroll: true });
                      }}
                    />
                  )}
                  <TranscriptList
                    ref={list}
                    rows={history}
                    scroller={scroller}
                    render={(row) => {
                      const view = (
                        <RowView
                          row={row}
                          latest={newest}
                          newer={replacements.get(row.key) ?? null}
                          showNewer={showNewer}
                        />
                      );
                      if (row.kind !== 'card') return view;
                      return (
                        <CardMotion
                          exitStartedAt={exitStarts.get(row.key)}
                          exitClipPct={exitClips.get(row.key)}
                          onSettleStart={(startedAt) => noteSettle(row.key, startedAt)}
                          onExitClip={(readClip) => noteExitClip(row.key, readClip)}
                          fresh={false}
                          follow={followCard}
                          onExit={exitKeys.has(row.key) ? () => finishExit(row.key) : undefined}
                        >
                          {view}
                        </CardMotion>
                      );
                    }}
                  />
                  {sentText.map((sent) => (
                    <PendingUserMessage
                      key={sent.started}
                      text={sent.text}
                      accepted={sent.accepted}
                    />
                  ))}
                  <div aria-live="off">
                    {tail.map((row) => {
                      if (row.kind !== 'card')
                        return (
                          <RowView
                            key={row.key}
                            row={row}
                            latest={newest}
                            newer={null}
                            showNewer={showNewer}
                          />
                        );
                      return (
                        <CardMotion
                          key={row.key}
                          exitStartedAt={exitStarts.get(row.key)}
                          exitClipPct={exitClips.get(row.key)}
                          onSettleStart={(startedAt) => noteSettle(row.key, startedAt)}
                          onExitClip={(readClip) => noteExitClip(row.key, readClip)}
                          fresh={freshCards.has(row.key)}
                          follow={followCard}
                          onExit={exitKeys.has(row.key) ? () => finishExit(row.key) : undefined}
                        >
                          <RowView row={row} latest={newest} newer={null} showNewer={showNewer} />
                        </CardMotion>
                      );
                    })}
                  </div>
                  {acknowledging && <RequestAcknowledgement botId={bot.id} text={acknowledging} />}
                  {chatId &&
                    !sending &&
                    !acknowledging &&
                    !canStopChat(chat, state) &&
                    !sentText.length &&
                    rows.some((row) => row.kind === 'bot') &&
                    !rows.some((row) => row.kind === 'user' || row.kind === 'queued-user') && (
                      <GreetingQuickReplies bot={bot} chatId={chatId} />
                    )}
                </>
              )}
            </div>
          </div>
          <BotComputerBar bot={bot} chatId={chatId} state={state} />
          <StatusLine
            input={feedbackInput}
            onShowFailure={showFailure}
            onShowAsk={showAsk}
            acknowledging={acknowledging}
            notice={arrivalNotice}
          />
          <VoiceModeDriver
            rows={rows}
            chatId={chatId}
            botName={bot.name}
            busy={!!sending || canStopChat(chat, state)}
            draftKey={composerKey(chatId ?? bot.id)}
            acknowledgement={acknowledging}
          />
          <ReactionRecoveryNotice />
          <PlayerBarSlot />
          <Composer
            history={rows.flatMap((row) =>
              row.kind === 'user' && !row.superseded ? [row.text] : [],
            )}
          />
        </section>
      </MessageInteractionScope>
    </HowContext.Provider>
  );
}
