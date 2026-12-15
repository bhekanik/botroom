import { useInfiniteQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowUpRight, LockKeyhole, MessageCircle, ShieldCheck } from 'lucide-react';
import { getV1, panelSnapshot, type Bot } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { Group, Row, quietButton } from '@/forms';
import { UserRequestPageSchema } from '../../../contracts/generated/client.generated.mjs';
import type { PanelClientRequest } from '../../../contracts/generated/api-types.generated.ts';
import { QuestionFeedback } from './QuestionFeedback';

const statusWords: Record<string, string> = {
  pending: 'Waiting for you',
  answered: 'Answered',
  saved: 'Provided',
  approved: 'Approved',
  allowed: 'Allowed',
  denied: 'Declined',
  cancelled: 'Cancelled',
  expired: 'Expired',
  withdrawn: 'Withdrawn',
  superseded: 'Replaced',
};

const kindWords: Record<string, string> = {
  conversation: 'Question in conversation',
  intent: 'Question',
  credential: 'Secure input',
  policy: 'Permission',
  approval: 'Computer approval',
  setting: 'Setting',
  skill: 'Skill',
  schedule: 'Schedule',
  'schedule-change': 'Schedule change',
  reconnect: 'App sign-in',
};

function requestIcon(kind: string) {
  if (kind === 'credential') return LockKeyhole;
  if (kind === 'policy' || kind === 'approval') return ShieldCheck;
  return MessageCircle;
}

function PastRequestItem({
  item,
  botId,
  chatId,
}: {
  item: PanelClientRequest;
  botId: string;
  chatId: string | null;
}) {
  const navigate = useNavigate();
  const Icon = requestIcon(item.kind);
  const offersFeedback =
    !!chatId &&
    (item.kind === 'conversation' || item.kind === 'intent') &&
    item.unneeded !== undefined;
  return (
    <div>
      <button
        type="button"
        onClick={() => {
          if (!chatId) return;
          void navigate({
            to: '/b/$botId/c/$chatId',
            params: { botId, chatId },
            search: {
              card: item.kind === 'conversation' ? `message-${item.sourceEntryId}` : item.id,
            },
          });
        }}
        className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/60 focus-visible:bg-accent focus-visible:outline-none"
      >
        <Icon
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="break-words text-base leading-5">{item.title}</span>
          <span className="text-xs text-muted-foreground">
            {kindWords[item.kind] ?? 'Request'} · {statusWords[item.status] ?? item.status}
          </span>
        </span>
        <ArrowUpRight
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
      </button>
      {offersFeedback && (
        <QuestionFeedback chatId={chatId} requestId={item.id} unneeded={item.unneeded === true} />
      )}
    </div>
  );
}

function usePastRequests(botId: string | null, bots: readonly Bot[]) {
  const { state } = useWorkspace();
  const available = panelSnapshot(state).userRequests?.available === true;
  const targetBotId = botId ?? bots[0]?.id ?? null;
  const desk = targetBotId
    ? (state.chats.find((c) => c.botId === targetBotId && c.kind === 'desk') ??
      state.chats.find((c) => c.botId === targetBotId))
    : null;
  const chatId = desk?.id ?? null;
  const account =
    state.people.find((person) => person.you)?.key ?? state.attention?.context ?? null;

  const query = useInfiniteQuery({
    queryKey: ['logs-requests', account, chatId],
    enabled: !!chatId && available && !!botId,
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) =>
      UserRequestPageSchema.parse(
        await getV1(
          `/api/v1/chats/${encodeURIComponent(chatId!)}/requests?offset=${pageParam}&limit=40`,
          signal,
        ),
      ),
    getNextPageParam: (page) => page.nextOffset ?? undefined,
  });

  const requests = [
    ...new Map(
      (query.data?.pages.flatMap((page) => page.requests) ?? []).map((item) => [item.id, item]),
    ).values(),
  ].filter((item) => !item.answerable);

  return { chatId, query, requests };
}

function PastRequestsBody({
  botId,
  chatId,
  requests,
  error,
  pending,
  onRetry,
}: {
  botId: string;
  chatId: string | null;
  requests: readonly PanelClientRequest[];
  error: Error | null;
  pending: boolean;
  onRetry: () => void;
}) {
  if (error) {
    return (
      <Row label="Could not load past requests" help={error.message}>
        <button type="button" className={quietButton} onClick={onRetry}>
          Try again
        </button>
      </Row>
    );
  }
  if (requests.length > 0) {
    return (
      <>
        {requests.map((item) => (
          <PastRequestItem key={`${chatId}:${item.id}`} item={item} botId={botId} chatId={chatId} />
        ))}
      </>
    );
  }
  return (
    <Row
      label={pending ? 'Loading past requests…' : 'No past requests'}
      help={
        pending ? undefined : 'Answered questions, approvals, and expired requests appear here.'
      }
    />
  );
}

export function LogsRequestsSection({
  botId,
  bots,
  showEmpty,
}: {
  botId: string | null;
  bots: readonly Bot[];
  showEmpty: boolean;
}) {
  const { chatId, query, requests } = usePastRequests(botId, bots);

  if (!botId) {
    if (!showEmpty) return null;
    return (
      <Group title="Past requests" headingLevel="h2">
        <Row
          label="Choose a bot to view its past requests"
          help="Select a bot from the filter above to see answered, declined, or expired requests."
        />
      </Group>
    );
  }

  if (!query.error && !requests.length && !showEmpty) return null;

  return (
    <div className="flex flex-col gap-2">
      <Group title="Past requests" headingLevel="h2">
        <PastRequestsBody
          botId={botId}
          chatId={chatId}
          requests={requests}
          error={query.error}
          pending={query.isPending}
          onRetry={() => void query.refetch()}
        />
      </Group>
      {query.hasNextPage && (
        <button
          type="button"
          disabled={query.isFetching}
          onClick={() => void query.fetchNextPage()}
          className="self-start rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-accent disabled:opacity-50"
        >
          {query.isFetching ? 'Loading…' : 'Load older requests'}
        </button>
      )}
    </div>
  );
}
