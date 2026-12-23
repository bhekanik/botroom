import { CARD_COPY, intentTitle, type CapabilityOfferView, type ShellReview } from '@/trust';
import { deadlineWords, type PolicyCard } from '@/data';
import { useSettingsNavigation } from '@/routes';
import { Button } from '@/components/ui/button';

export function ManageLink({ section }: { section: 'trust' | 'permissions' }) {
  const settings = useSettingsNavigation();
  return (
    <Button
      onClick={() => settings.open('safety')}
      variant="link"
      className="text-sm text-muted-foreground font-normal"
    >
      {section === 'trust' ? CARD_COPY.manageTrust : CARD_COPY.manageAlways}
    </Button>
  );
}

export function ExactIds({
  card,
  review,
  offer,
}: {
  card: PolicyCard;
  review: ShellReview;
  offer: CapabilityOfferView | null;
}) {
  const maxBytes = offer?.sink === 'net.send' ? offer.scope.maxBytes : undefined;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 font-mono text-[13px] text-muted-foreground">
      <dt>Card</dt>
      <dd className="break-all">{card.id}</dd>
      {review.jobId && (
        <>
          <dt>Job</dt>
          <dd className="break-all">{review.jobId}</dd>
        </>
      )}
      {maxBytes !== undefined && (
        <>
          <dt>Bytes</dt>
          <dd>at most {maxBytes.toLocaleString()}</dd>
        </>
      )}
    </dl>
  );
}

export function BotSays({ bot, intent }: { bot: string; intent: ShellReview['intent'] }) {
  const title = intentTitle(intent);
  if (!title) return null;
  return (
    <p className="text-sm" data-bot-says>
      {CARD_COPY.says(bot, title)}
    </p>
  );
}

export function ShellFooter({
  owner,
  deadline,
  zone,
}: {
  owner: boolean;
  deadline: PolicyCard['deadline'];
  zone: Parameters<typeof deadlineWords>[1];
}) {
  return (
    <>
      {!owner && <p className="text-sm">{CARD_COPY.ownerOnly}</p>}
      <p className="text-xs">
        Valid until {deadlineWords(deadline, zone) ?? 'the task ends'}. Nothing runs unless you
        allow it.
      </p>
    </>
  );
}
