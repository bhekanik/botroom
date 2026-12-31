import { type Row } from '@/transcript';
import { useWorkspace } from '@/workspace-context';
import { ComputerFileCard } from './ComputerFileCard';
import {
  BotMessage,
  DaySeparator,
  FailureRow,
  StopNoticeRow,
  NewMessagesDivider,
  NotificationRow,
  StoppedRow,
  UserMessage,
} from './MessageRows';
import { WorkLine } from './WorkLine';
import { BotTalkRow } from './BotTalkRow';
import { HelperAskedRow } from './HelperAskedRow';
import { SearchSetupCard } from '@/web-search';
import { RecentWorkStep } from './RecentWorkStep';
import { ConversationGoalList } from './ConversationGoalList';
import { QueuedSteeringMessage } from './QueuedSteeringMessage';
import { HtmlCard } from './cards/HtmlCard';
import { PublishedPageRow } from '@/bot-pages';
import { GoalNoticeRow } from '@/decision-cards';
import { CardRow } from './cards/CardRow';

export function RowView({
  row,
  latest,
  newer,
  showNewer,
}: {
  row: Row;
  latest: { reply: string | null; own: string | null };
  newer: string | null;
  showNewer: (key: string) => void;
}) {
  const { state, bot } = useWorkspace();
  if (isConversationMessage(row))
    return <ConversationMessageRow row={row} latest={latest} newer={newer} showNewer={showNewer} />;
  if (isConversationNotice(row)) return <ConversationNoticeRow row={row} />;
  if (isDelivery(row)) return <DeliveryRow row={row} />;
  switch (row.kind) {
    case 'day':
      return <DaySeparator label={row.label} zone={row.zone} />;
    case 'new-messages':
      return <NewMessagesDivider />;
    case 'recent-work':
      return <RecentWorkStep id={row.key} brief={row.brief} zone={state.settings.timezone} />;
    case 'goals':
      return <ConversationGoalList chatId={row.key} goals={row.goals} />;
    case 'queued-user':
      return <QueuedSteeringMessage row={row} botName={bot!.name} />;
    case 'work':
      return <WorkLine row={row} />;
    case 'bot-talk':
      return <BotTalkRow row={row} />;
    case 'helper-asked':
      return <HelperAskedRow row={row} />;
    case 'search-setup':
      return <SearchSetupCard key={row.key} id={row.key} resumable={row.resumable} />;
    case 'card':
      return <CardRow card={row.card} more={row.more} />;
  }
}

const conversationMessageKinds = ['user', 'bot', 'live'] as const;
type ConversationMessageKind = (typeof conversationMessageKinds)[number];
const conversationMessageRows: ReadonlySet<Row['kind']> = new Set(conversationMessageKinds);
function isConversationMessage(row: Row): row is Extract<Row, { kind: ConversationMessageKind }> {
  return conversationMessageRows.has(row.kind);
}

function ConversationMessageRow({
  row,
  latest,
  newer,
  showNewer,
}: {
  row: Extract<Row, { kind: ConversationMessageKind }>;
  latest: { reply: string | null; own: string | null };
  newer: string | null;
  showNewer: (key: string) => void;
}) {
  const { bot, chatId, chat, sending } = useWorkspace();
  const idle = !!chat && !chat.busy && !sending;
  const answered = idle && chat.lastRunStatus === 'completed';
  const onShowNewer = newer ? () => showNewer(newer) : undefined;
  switch (row.kind) {
    case 'user':
      return (
        <UserMessage
          rowKey={row.key}
          messageTarget={row.messageTarget}
          replyTo={row.replyTo}
          files={row.files}
          anchor={row.anchor}
          text={row.text}
          date={row.date}
          entryId={row.entryId ?? null}
          superseded={row.superseded === true}
          edited={row.edited === true}
          onShowNewer={onShowNewer}
          latest={latest.own === row.key}
          canEdit={
            latest.own === row.key &&
            idle &&
            (chat?.lastRunStatus === 'completed' || chat?.lastRunStatus === 'failed')
          }
        />
      );
    case 'bot':
      return (
        <BotMessage
          messageTarget={row.messageTarget}
          rowKey={row.key}
          anchor={row.anchor}
          callSummaryId={row.callSummaryId}
          botId={bot!.id}
          botName={bot!.name}
          chatId={chatId}
          text={row.text}
          date={row.date}
          receivedId={row.receivedId}
          runStart={row.runStart}
          entryId={row.entryId ?? null}
          superseded={row.superseded === true}
          onShowNewer={onShowNewer}
          media={row.media}
          favicons={row.favicons}
          provenance={row.provenance}
          latest={latest.reply === row.key}
          canRegenerate={latest.reply === row.key && answered}
        />
      );
    case 'live':
      return (
        <BotMessage
          botId={bot!.id}
          botName={bot!.name}
          text={row.text}
          date={null}
          receivedId={null}
          runStart
          live
        />
      );
  }
}

const conversationNoticeKinds = [
  'stop-notice',
  'failure',
  'stopped',
  'notification',
  'goal-notice',
] as const;
type ConversationNoticeKind = (typeof conversationNoticeKinds)[number];
const conversationNoticeRows: ReadonlySet<Row['kind']> = new Set(conversationNoticeKinds);
function isConversationNotice(row: Row): row is Extract<Row, { kind: ConversationNoticeKind }> {
  return conversationNoticeRows.has(row.kind);
}

function ConversationNoticeRow({ row }: { row: Extract<Row, { kind: ConversationNoticeKind }> }) {
  const { bot, chatId } = useWorkspace();
  switch (row.kind) {
    case 'notification':
      return <NotificationRow label={row.label} text={row.text} anchor={row.anchor} />;
    case 'goal-notice':
      return <GoalNoticeRow workItemId={row.workItemId} text={row.text} />;
    case 'stop-notice':
      return <StopNoticeRow botId={bot!.id} text={row.text} anchor={row.anchor} />;
    case 'failure':
      return (
        <FailureRow
          botId={bot!.id}
          chatId={chatId}
          text={row.text}
          date={row.date}
          receivedId={row.receivedId}
          failure={row.failure}
          latest={row.latest}
          ended={row.ended}
          recovering={row.recovering}
        />
      );
    case 'stopped':
      return (
        <StoppedRow
          botId={bot!.id}
          chatId={chatId}
          latest={row.latest}
          cut={row.cut}
          alone={row.alone}
        />
      );
  }
}

const deliveryKinds = ['page', 'file', 'html'] as const;
type DeliveryKind = (typeof deliveryKinds)[number];
const deliveryRows: ReadonlySet<Row['kind']> = new Set(deliveryKinds);
function isDelivery(row: Row): row is Extract<Row, { kind: DeliveryKind }> {
  return deliveryRows.has(row.kind);
}

function DeliveryRow({ row }: { row: Extract<Row, { kind: DeliveryKind }> }) {
  const { bot, chatId } = useWorkspace();
  switch (row.kind) {
    case 'page':
      return chatId ? (
        <div className="flex gap-3 pt-1">
          <div className="w-5 shrink-0" />
          <div className="min-w-0 flex-1">
            <PublishedPageRow botId={bot!.id} pageId={row.pageId} title={row.title} />
          </div>
        </div>
      ) : null;
    case 'file':
      return <ComputerFileCard file={row.file} />;
    case 'html':
      return chatId ? (
        <HtmlCard
          chatId={chatId}
          callId={row.callId}
          entryId={row.entryId}
          title={row.title}
          html={row.html}
          height={row.height}
          scripts={row.scripts}
        />
      ) : null;
  }
}
