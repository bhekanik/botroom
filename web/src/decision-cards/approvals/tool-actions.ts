import { CARD_COPY, TOOL_COPY, TRUST_COPY } from '@/trust';
import type { CardAction } from '../card-shortcuts';

export function toolActions({
  grantOnly,
  canGrant,
  busy,
  onDecide,
  onGrant,
}: {
  grantOnly: boolean;
  canGrant: boolean;
  busy: boolean;
  onDecide: (choice: 'allow' | 'deny') => void;
  onGrant: () => void;
}): CardAction[] {
  const actions: CardAction[] = [
    {
      label: grantOnly ? TOOL_COPY.grantOnlyDeny : CARD_COPY.deny,
      tone: 'secondary',
      disabled: busy,
      onClick: () => onDecide('deny'),
    },
  ];
  if (canGrant)
    actions.push({
      label: TRUST_COPY.grantOpen,
      tone: grantOnly ? 'primary' : 'secondary',
      disabled: busy,
      onClick: onGrant,
    });
  if (!grantOnly)
    actions.push({
      label: CARD_COPY.allow,
      tone: 'primary',
      disabled: busy,
      onClick: () => onDecide('allow'),
    });
  return actions;
}
