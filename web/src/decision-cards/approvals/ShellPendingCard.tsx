import { DecisionCard, ExactBlock } from '../DecisionCard';
import { type useDecision } from '../decision-state';
import { type CardAction } from '../card-shortcuts';
import {
  CARD_COPY,
  TRUST_COPY,
  boundaryLine,
  plainFlag,
  plainReason,
  unreadableFlag,
  GrantSheet,
  type CapabilityOfferView,
  type ExpiryChoice,
  type GrantScope,
  type ShellReview,
} from '@/trust';
import { shortTime, type PolicyCard } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { BoundaryNote } from './BoundaryNote';
import { CommandExplanation } from './CommandExplanation';
import { BotSays, ExactIds, ShellFooter } from './ShellCardParts';

function provenanceLine(review: ShellReview, offer: CapabilityOfferView): string {
  const counts = new Map<string, number>();
  for (const name of review.read.names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const privateData = review.read.private || offer.dataClass === 'private';
  if (!counts.size) return TRUST_COPY.dataClass(privateData ? 'private' : 'public');
  const read = [...counts]
    .slice(0, 3)
    .map(([name, count]) => `${name} ${count}`)
    .join(' · ');
  return `Read: ${read} · ${privateData ? 'Private' : 'Public'}`;
}

function ShellCommand({ command }: { command: string }) {
  return (
    <ExactBlock>
      <span data-shell-command>{command}</span>
    </ExactBlock>
  );
}

function CrossingBody({ review, offer }: { review: ShellReview; offer: CapabilityOfferView }) {
  return (
    <>
      <p className="text-base text-foreground/90" data-crossing-leaves>
        {TRUST_COPY.leaves(offer)}
      </p>
      <p className="text-sm" data-crossing-sources>
        {provenanceLine(review, offer)}
      </p>
      <ShellCommand command={review.command} />
      <BoundaryNote line={boundaryLine(review.boundary, review.computer)} />
    </>
  );
}

function Reason({ review }: { review: ShellReview }) {
  if (!review.reason) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm font-medium text-foreground/90">{CARD_COPY.why}</p>
      {review.flagged.length > 0 ? (
        <ul className="flex list-disc flex-col gap-0.5 pl-5 text-sm">
          {review.flagged.slice(0, 4).map((item) => (
            <li key={item}>{plainFlag(item)}</li>
          ))}
          {review.flagged.length > 4 && <li>and {review.flagged.length - 4} more</li>}
        </ul>
      ) : (
        <p className="text-sm">{plainReason(review.reason)}</p>
      )}
    </div>
  );
}

function CommandBody({ review }: { review: ShellReview }) {
  return (
    <>
      <CommandExplanation command={review.command} />
      <ShellCommand command={review.command} />
      {review.cwd && review.cwd !== '~' && <p className="text-sm">{CARD_COPY.where(review.cwd)}</p>}
      <BoundaryNote line={boundaryLine(review.boundary, review.computer)} />
      <Reason review={review} />
      {review.flagged.some(unreadableFlag) && (
        <p className="text-sm" data-opaque-payload>
          {TRUST_COPY.opaque}
        </p>
      )}
    </>
  );
}

function cardFace(bot: string, review: ShellReview) {
  const offer = review.capabilityOffer;
  if (!offer) return { eyebrow: CARD_COPY.eyebrow(bot), title: CARD_COPY.title(review.computer) };
  return {
    eyebrow: TRUST_COPY.eyebrow(bot, offer),
    title: TRUST_COPY.title(offer),
    crossing: true,
    preview: <p className="text-sm text-muted-foreground">{TRUST_COPY.preview(offer)}</p>,
  };
}

export function ShellPendingCard({
  card,
  review,
  owner,
  canGrant,
  actions,
  decision,
  granting,
  onGrantingChange,
  onGrant,
}: {
  card: PolicyCard;
  review: ShellReview;
  owner: boolean;
  canGrant: boolean;
  actions: CardAction[];
  decision: ReturnType<typeof useDecision>;
  granting: boolean;
  onGrantingChange: (open: boolean) => void;
  onGrant: (expiry: ExpiryChoice, scope: GrantScope) => void;
}) {
  const { state, bot } = useWorkspace();
  const zone = state.settings.timezone;
  const offer = review.capabilityOffer;
  return (
    <>
      <DecisionCard
        id={`policy-${card.id}`}
        botId={bot!.id}
        {...cardFace(bot!.name, review)}
        time={shortTime(card.created, zone)}
        problem={offer && granting ? undefined : decision.problem}
        actions={actions}
        exact={<ExactIds card={card} review={review} offer={offer} />}
      >
        <BotSays bot={bot!.name} intent={review.intent} />
        {offer ? <CrossingBody review={review} offer={offer} /> : <CommandBody review={review} />}
        <ShellFooter owner={owner} deadline={card.deadline} zone={zone} />
      </DecisionCard>
      {offer && canGrant && (
        <GrantSheet
          open={granting}
          onOpenChange={onGrantingChange}
          bot={bot!.name}
          crossing={TRUST_COPY.sink(offer)}
          to={TRUST_COPY.destination(offer)}
          data={TRUST_COPY.dataClass(offer.dataClass)}
          expiries={offer.expiries}
          defaultExpiry={offer.expiry}
          preview={offer.sink === 'net.send' ? TRUST_COPY.preview(offer) : undefined}
          busy={decision.busy}
          problem={granting ? decision.problem : undefined}
          onGrant={onGrant}
        />
      )}
    </>
  );
}
