import type { CardRef } from '@/transcript';
import { cardView } from './card-view-surface';

const CardView = cardView.Component;

export function CardRow({ card, more = 0 }: { card: CardRef; more?: number }) {
  const view = <CardView card={card} />;
  if (!more) return view;
  return (
    <>
      {view}
      <p data-ask-queue className="mt-2 pl-4 text-sm text-muted-foreground">
        {more} more after this
      </p>
    </>
  );
}
