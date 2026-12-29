import { useDismissed } from '@/lib';
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { askQueue, ledgerRequests, loadAround, type Row } from '@/transcript';
import { useToast } from '@/components';
import type { WorkspaceValue } from '@/workspace-context';
import { settingsPlace } from '../../../contracts/display/waiting-words.ts';
import { deepLinkRow } from './deep-link-row';
import { holdInView } from './hold-in-view';
import { STILL_WAITING, stillWaiting } from './needs-place';
import { pulseTarget } from './pulse-target';
import type { TranscriptHandle } from './TranscriptList';

const LOOK_FRAMES = 120;

type Snapshot = {
  rows: Row[];
  attention: WorkspaceValue['state']['attention'];
  userRequests: WorkspaceValue['state']['userRequests'];
  receipts: NonNullable<NonNullable<WorkspaceValue['state']['view']>['receipts']>;
};

type Search = {
  card: string;
  chatId: string;
  client: QueryClient;
  latest: RefObject<Snapshot>;
  list: RefObject<TranscriptHandle | null>;
  scroller: RefObject<HTMLDivElement | null>;
  requested: RefObject<string | null>;
  loading: RefObject<boolean>;
};

type Finish = (target: HTMLElement | null) => void;

function findCard({ card, latest, scroller }: Search): HTMLElement | null | undefined {
  const message = card.startsWith('message-')
    ? latest.current.rows.find(
        (row) => row.kind === 'bot' && String(row.entryId) === card.slice('message-'.length),
      )
    : null;
  const node = message
    ? scroller.current?.querySelector<HTMLElement>(
        `[data-row-key="${CSS.escape(message.key)}"] [data-message]`,
      )
    : document.getElementById(card);
  return node?.closest<HTMLElement>('[data-run-cost]') ?? node;
}

function revealCard(
  { card, chatId, client, latest, list, requested, loading }: Search,
  finish: Finish,
) {
  const where = deepLinkRow(
    card,
    latest.current.rows,
    latest.current.attention,
    latest.current.receipts,
  );
  if (where.key) list.current?.scrollToKey(where.key, 'center');
  else if ((where.run || where.entry) && requested.current !== `${chatId}:${card}`) {
    requested.current = `${chatId}:${card}`;
    loading.current = true;
    void loadAround(
      client,
      chatId,
      where.run ? { around: where.run } : { entry: where.entry! },
    ).then((ok) => {
      loading.current = false;
      if (!ok) finish(null);
    });
  }
}

function lookForCard(search: Search, onDone: Finish): () => void {
  let done = false,
    frames = 0,
    frame = 0;
  const finish: Finish = (target) => {
    if (done) return;
    done = true;
    onDone(target);
  };
  const attempt = () => {
    if (done) return;
    const target = findCard(search);
    if (target) return finish(target);
    revealCard(search, finish);
    if (++frames < LOOK_FRAMES) frame = requestAnimationFrame(attempt);
    else if (!search.loading.current) finish(null);
  };
  attempt();
  return () => {
    done = true;
    cancelAnimationFrame(frame);
  };
}

export function useCardLanding({
  ws: { state, bot, chat, chatId, loadingChat, settled, card },
  grantTarget,
  anchorPending,
  rows,
  list,
  scroller,
  begin,
}: {
  ws: WorkspaceValue;
  grantTarget: string | undefined;
  anchorPending: boolean;
  rows: Row[];
  list: RefObject<TranscriptHandle | null>;
  scroller: RefObject<HTMLDivElement | null>;
  begin: () => void;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const grantVisit = useRouterState({
    select: (s) => (grantTarget ? s.location.state.__TSR_key : undefined),
  });
  const toast = useToast();
  const latest = useRef<Snapshot>({
    rows,
    attention: state.attention,
    userRequests: state.userRequests,
    receipts: [],
  });
  useLayoutEffect(() => {
    latest.current = {
      rows,
      attention: state.attention,
      userRequests: state.userRequests,
      receipts: state.view?.receipts ?? [],
    };
  });
  const linkOrigin = useRef<Element | null>(null);
  useLayoutEffect(() => {
    linkOrigin.current = card ? document.activeElement : null;
  }, [card, chatId]);
  const dismissed = useDismissed();
  const linkedCard = useMemo(() => {
    if (!card || !chat || !bot || grantTarget) return card;
    const queue = askQueue(state, chat.id, undefined, dismissed);
    return queue.waiting.includes(card) ? queue.live : card;
  }, [card, state, chat, bot, grantTarget, dismissed]);
  const requested = useRef<string | null>(null);
  const loadingCard = useRef(false);
  const landedCard = useRef<string | null>(null);
  const releaseCard = useRef<() => void>(undefined);
  useEffect(() => () => releaseCard.current?.(), [chatId]);
  useEffect(() => {
    const card = linkedCard;
    if (!card) landedCard.current = null;
    if (!card || loadingChat || !settled || !chatId || anchorPending || !scroller.current) return;
    if (settingsPlace(card)) return;
    const landing = JSON.stringify([grantTarget ? grantVisit : null, chatId, card]);
    if (landedCard.current === landing) return;
    begin();
    const hold = (target: HTMLElement) => {
      if (!scroller.current) return false;
      releaseCard.current?.();
      const releaseView = holdInView(scroller.current, target);
      const stopPulse = pulseTarget(target);
      releaseCard.current = () => {
        releaseView();
        stopPulse();
      };
      const active = document.activeElement;
      if (!grantTarget && (active === linkOrigin.current || !active?.closest('[data-bot-panel]')))
        target.focus({ preventScroll: true });
      return true;
    };
    const explain = () => {
      const pendingInLedger = ledgerRequests(latest.current.userRequests).some(
        (request) => request.id === card && request.status === 'pending',
      );
      if (stillWaiting(card, latest.current.attention) || pendingInLedger) {
        toast.show(STILL_WAITING, {
          label: 'Open requests',
          run: () => void navigate({ to: '.', search: (prev) => ({ ...prev, panel: 'work' }) }),
        });
      } else {
        toast.show('That item was already handled.');
      }
    };
    return lookForCard(
      {
        card,
        chatId,
        client,
        latest,
        list,
        scroller,
        requested,
        loading: loadingCard,
      },
      (target) => {
        if (landedCard.current === landing) return;
        landedCard.current = landing;
        if (!target || !hold(target)) explain();
        if (grantTarget) {
          return;
        }
        void navigate({ to: '.', search: (prev) => ({ ...prev, card: undefined }), replace: true });
      },
    );
  }, [
    linkedCard,
    grantTarget,
    grantVisit,
    chatId,
    loadingChat,
    settled,
    anchorPending,
    rows,
    navigate,
    client,
    begin,
    toast,
    list,
    scroller,
  ]);
}
