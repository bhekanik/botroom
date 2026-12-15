import { CARD_COPY, TRUST_COPY, type CapabilityOfferView } from '@/trust';
import type { CardAction } from '../card-shortcuts';

export function shellActions({
  offer,
  canGrant,
  rememberFor,
  busy,
  onDecide,
  onGrant,
}: {
  offer: CapabilityOfferView | null;
  canGrant: boolean;
  rememberFor: string | null;
  busy: boolean;
  onDecide: (choice: 'allow' | 'deny', remember?: boolean) => void;
  onGrant: () => void;
}): CardAction[] {
  const actions: CardAction[] = [
    {
      label: CARD_COPY.deny,
      tone: offer?.sink === 'net.send' ? 'destructive' : 'secondary',
      disabled: busy,
      onClick: () => onDecide('deny'),
    },
  ];
  if (canGrant)
    actions.push({
      label: TRUST_COPY.grantOpen,
      tone: 'secondary',
      disabled: busy,
      onClick: onGrant,
    });
  actions.push({
    label: CARD_COPY.allow,
    tone: 'primary',
    disabled: busy,
    onClick: () => onDecide('allow'),
  });
  if (rememberFor !== null)
    actions.push({
      label: CARD_COPY.always(rememberFor),
      tone: 'link',
      disabled: busy,
      onClick: () => onDecide('allow', true),
    });
  return actions;
}
