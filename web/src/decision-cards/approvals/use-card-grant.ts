import { type CapabilityOfferView } from '@/trust';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GrantVisitContext, useWorkspace } from '@/workspace-context';
import type { PolicyCard } from '@/data';

export type GrantBinding = { visit: string; fingerprint: string };
const sameBinding = (a: GrantBinding | null, b: GrantBinding) =>
  !!a && a.visit === b.visit && a.fingerprint === b.fingerprint;

export type GrantReviewFacts = {
  canGrant: boolean;
  pending: boolean;
  loadingChat: boolean;
  error: boolean;
  cardChatId: string;
  chatId: string | null;
  chatMatchesBot: boolean;
  deadline: number | null | undefined;
  now: number;
};
export const grantReviewable = (f: GrantReviewFacts): boolean =>
  f.canGrant &&
  f.pending &&
  !f.loadingChat &&
  !f.error &&
  f.cardChatId === f.chatId &&
  f.chatMatchesBot &&
  (!f.deadline || f.deadline > f.now);

export type GrantSheetEvent = {
  type: 'open' | 'close';
  rendered: GrantBinding;
  current: GrantBinding;
  reviewable: boolean;
};
export type GrantSheetOutcome =
  | { disposition: 'applied'; opened: GrantBinding | null }
  | { disposition: 'ignored'; reason: 'stale_binding' };
export function reduceGrantSheet(event: GrantSheetEvent): GrantSheetOutcome {
  if (!sameBinding(event.current, event.rendered))
    return { disposition: 'ignored', reason: 'stale_binding' };
  return {
    disposition: 'applied',
    opened: event.type === 'open' && event.reviewable ? event.rendered : null,
  };
}
const grantSheetOpen = (
  opened: GrantBinding | null,
  current: GrantBinding,
  reviewable: boolean,
): boolean => reviewable && sameBinding(opened, current);

export function useCardGrant(
  card: PolicyCard,
  offer: CapabilityOfferView | null,
  canGrant: boolean,
  pending: boolean,
) {
  const ws = useWorkspace();
  const { grantVisit, claimGrant, dismissGrant } = useContext(GrantVisitContext);
  const visit = JSON.stringify([grantVisit, ws.botId, ws.chatId, ws.card, ws.grant]);
  const fingerprint = JSON.stringify([card.id, card.fingerprint, card.revision, offer]);
  const binding: GrantBinding = { visit, fingerprint };
  const current = useRef(binding);
  useLayoutEffect(() => {
    current.current = { visit, fingerprint };
  }, [visit, fingerprint]);
  const [opened, setOpened] = useState<GrantBinding | null>(null);
  const [now, setNow] = useState(Date.now);
  const valid = grantReviewable({
    canGrant,
    pending,
    loadingChat: ws.loadingChat,
    error: !!ws.error,
    cardChatId: card.chatId,
    chatId: ws.chatId,
    chatMatchesBot: !!ws.chat && ws.chat.botId === ws.botId,
    deadline: card.deadline,
    now: Math.max(now, Date.now()),
  });
  const linked = ws.grant === 'open' && ws.card === `policy-${card.id}`;

  useEffect(() => {
    if (!pending || !canGrant || !card.deadline || card.deadline <= now) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(card.deadline - now, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [card.deadline, now, pending, canGrant]);

  useEffect(() => {
    if (!linked || ws.loadingChat || ws.error || card.chatId !== ws.chatId) return;
    if (claimGrant?.(visit) && valid) setOpened({ visit, fingerprint });
  }, [
    linked,
    valid,
    visit,
    fingerprint,
    ws.loadingChat,
    ws.error,
    ws.chatId,
    card.chatId,
    claimGrant,
  ]);

  const open = grantSheetOpen(opened, binding, valid);
  if (opened && !open) setOpened(null);

  const onOpenChange = (next: boolean) => {
    const toggled = reduceGrantSheet({
      type: next ? 'open' : 'close',
      rendered: binding,
      current: current.current,
      reviewable: valid,
    });
    if (toggled.disposition === 'ignored') return;
    setOpened(toggled.opened);
    if (!next && linked) dismissGrant?.();
  };
  return { open, onOpenChange };
}
