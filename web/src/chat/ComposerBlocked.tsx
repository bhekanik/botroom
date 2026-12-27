import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { groupKey, useGroupTranscript } from '@/data';
import type { Bot, Chat, WorkspaceState } from '@/data';
import { useDismissed } from '@/lib';
import { canSend, canStartChats, chatGroup, startBlockedLine } from '@/sharing';
import { StopRunButton } from './StopRunButton';
import { isStopRetryOpen } from './stop-retry';
import { Button } from '@/components/ui/button';

type ComposerBlockedProps = {
  state: Pick<WorkspaceState, 'groups' | 'bots'>;
  chat: Chat | null;
  bot: Bot | null | undefined;
  openGroup: (groupId: string) => void;
  refresh: () => Promise<void>;
};

function Shelf({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[760px] px-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-4">
      {children}
    </div>
  );
}

function GroupThreadStop({
  groupId,
  chatId,
  runId,
  refresh,
}: {
  groupId: string;
  chatId: string;
  runId: string;
  refresh: () => Promise<void>;
}) {
  const client = useQueryClient();
  const { data } = useGroupTranscript(groupId);
  const dismissed = useDismissed();
  const retry = data?.stopRetry.find(
    (row) => row.chatId === chatId && row.runId === runId && isStopRetryOpen(row, dismissed),
  );
  if (
    !retry &&
    !data?.status.some((row) => row.chatId === chatId && row.forYou && row.stopRunId === runId)
  )
    return null;

  const refreshGroup = async () => {
    await Promise.all([client.invalidateQueries({ queryKey: groupKey(groupId) }), refresh()]);
  };
  return <StopRunButton key={runId} runId={runId} retry={retry} refresh={refreshGroup} />;
}

export function composerBlocked({ state, chat, bot, openGroup, refresh }: ComposerBlockedProps) {
  const group = chatGroup(state, chat);
  if (chat && !canSend(chat) && group) {
    return (
      <Shelf>
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[20px] border border-border bg-card px-4 py-3 text-sm text-muted-foreground"
        >
          <span className="min-w-0 basis-full sm:flex-1">
            Replies to {bot?.name ?? 'this bot'} go through {group.title}.
          </span>
          {chat.lastRunId &&
            (chat.lastRunStatus === 'running' || chat.stopRetry?.runId === chat.lastRunId) && (
              <GroupThreadStop
                groupId={group.id}
                chatId={chat.id}
                runId={chat.lastRunId}
                refresh={refresh}
              />
            )}
          <Button onClick={() => openGroup(group.id)}>Back to {group.title}</Button>
        </div>
      </Shelf>
    );
  }
  const line =
    chat && !canSend(chat)
      ? `${bot?.name ?? 'This bot'} is no longer shared with you. You can still read this conversation.`
      : !chat && bot && !canStartChats(bot)
        ? startBlockedLine(bot)
        : null;
  if (!line) return null;
  return (
    <Shelf>
      <p
        role="status"
        className="rounded-[20px] border border-border bg-card px-4 py-3.5 text-sm text-muted-foreground"
      >
        {line}
      </p>
    </Shelf>
  );
}
