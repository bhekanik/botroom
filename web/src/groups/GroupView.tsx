import { useCallback, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { DismissReminder } from '@/decision-cards';
import { JumpToLatest, MessageInteractionScope, ReactionRecoveryNotice } from '@/chat';
import { PlayerBarSlot, VoiceModeDriver } from '@/voice';
import { composerKey, groupKey, useGroupTranscript, type TranscriptItem } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { ClosingNotice } from './ClosingNotice';
import { botsAreBusy, quoteOf, replyTargets, spokenRows } from './group-transcript-rows';
import { GroupComposer, type GroupComposerHandle } from './GroupComposer';
import { useGroupAccent, useGroupTitle } from './GroupFaces';
import { GroupHeader } from './GroupHeader';
import { GroupHistory } from './GroupHistory';
import { Status } from './GroupStatus';
import { GroupUnavailable } from './GroupUnavailable';
import { useGroupSends } from './SentInGroup';
import { useFollowNewest, useGroupPosition } from './use-group-position';
import { useGroupReadReceipt } from './use-group-read-receipt';

export { GroupPanelSlot } from './GroupPanel';

const noItems: TranscriptItem[] = [];

export function GroupView({ groupId }: { groupId: string }) {
  const { state, narrow, refresh } = useWorkspace();
  const client = useQueryClient();
  const group = state.groups.find((g) => g.id === groupId);
  const query = useGroupTranscript(group ? groupId : null);
  const accent = useGroupAccent(group);
  const title = useGroupTitle(group);
  const transcript = query.data;
  const items = transcript?.items ?? noItems;
  const mention = state.attention?.items.find(
    (item) => item.kind === 'escalation' && item.groupId === groupId,
  );
  const context = state.attention?.context ?? null;
  const composer = useRef<GroupComposerHandle>(null);
  const position = useGroupPosition(groupId, transcript);
  const targets = useMemo(() => replyTargets(items), [items]);
  const reply = useCallback((item: TranscriptItem, name: string) => {
    composer.current?.reply(quoteOf(item, name));
  }, []);
  const bots = useMemo(
    () =>
      (group?.bots ?? []).map((id) => ({
        id,
        name: state.bots.find((bot) => bot.id === id)?.name ?? 'A bot',
      })),
    [group?.bots, state.bots],
  );
  const spoken = useMemo(() => spokenRows(items), [items]);
  useGroupReadReceipt(group, transcript);
  const { sends, onSend } = useGroupSends(groupId, items, position.scroller);
  useFollowNewest(position, items.length + sends.length);

  if (!group) return <GroupUnavailable />;
  return (
    <MessageInteractionScope
      key={`${context}:${groupId}`}
      chatId={groupId}
      scope="group"
      context={context}
      targets={targets}
      reveal={position.reveal}
    >
      <section
        aria-label={title}
        className="bot-scope relative flex h-full min-h-0 flex-col"
        style={accent}
      >
        <GroupHeader group={group} title={title} narrow={narrow} />
        <ClosingNotice group={group} />
        <GroupHistory
          groupId={groupId}
          singleBot={group.bots.length === 1}
          query={query}
          position={position}
          onReply={reply}
          writable={!group.archived && !!context}
          sends={sends}
        />
        <JumpToLatest
          controls="group-transcript"
          visible={position.showLatest}
          onJump={position.jumpToLatest}
        />
        {transcript && (
          <Status transcript={transcript} addressed={sends.flatMap((send) => send.addressed)} />
        )}
        <VoiceModeDriver
          key={groupId}
          rows={spoken}
          chatId={null}
          botName={title}
          busy={botsAreBusy(transcript)}
          draftKey={composerKey(`group:${groupId}`)}
        />
        <ReactionRecoveryNotice />
        <PlayerBarSlot />
        {mention && (
          <div className="flex items-center justify-center gap-2 text-sm">
            <span>
              {bots.find(
                (bot) => bot.id === state.chats.find((chat) => chat.id === mention.chatId)?.botId,
              )?.name ?? 'A bot'}{' '}
              asked for you
            </span>
            <DismissReminder key={mention.target} chatId={mention.chatId} target={mention.target} />
          </div>
        )}
        <GroupComposer
          key={`${context}:${groupId}`}
          ref={composer}
          group={group}
          bots={bots}
          placeholder={`Message ${title}`}
          disabled={
            group.archived ? 'This group was tidied. Restore it to keep talking.' : undefined
          }
          onSend={(event) => {
            if (event.type === 'sending') position.follow();
            onSend(event);
          }}
          onSent={() => {
            void client.invalidateQueries({ queryKey: groupKey(group.id) });
            void refresh();
          }}
        />
      </section>
    </MessageInteractionScope>
  );
}
