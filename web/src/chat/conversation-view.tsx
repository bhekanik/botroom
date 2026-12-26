import { ArrowUp } from 'lucide-react';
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
import { Button } from '@/components/ui/button';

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
  outOfDate,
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
          <div className="pointer-events-none absolute inset-x-0 top-16 z-10 flex flex-col items-center gap-2 px-4">
            {outOfDate && (
              <p
                role="alert"
                className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full bg-accent py-1 pr-1 pl-3 text-sm text-foreground"
              >
                <span className="min-w-0">{statusReason(error)}</span>
                <Button
                  onClick={() => void retryStatus()}
                  disabled={retryingStatus}
                  variant="ghost"
                  size="xs"
                  className="rounded-full text-current underline-offset-4 hover:bg-background/60 hover:text-current hover:underline"
                >
                  {retryingStatus ? 'Trying…' : 'Try again'}
                </Button>
              </p>
            )}
            {earlierUnread > 0 && (
              <Button
                data-earlier-unread
                onClick={jumpToEarlier}
                variant="outline"
                className="pointer-events-auto rounded-full bg-background text-info"
              >
                <ArrowUp aria-hidden />
                {earlierUnread} earlier unread {earlierUnread === 1 ? 'message' : 'messages'}
              </Button>
            )}
          </div>
          <div
            ref={scroller}
            onScroll={() => {
              const el = scroller.current!;
              const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
              if (gap <= 1) following.current = false;
              nearBottom.current = following.current || gap < NEAR_BOTTOM;
              scheduleReceipts();
              countEarlierUnread();
              checkFailureSeen();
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
            failureSeen={failureSeen}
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
