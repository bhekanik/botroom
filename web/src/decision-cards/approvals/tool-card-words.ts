import { TOOL_COPY, TRUST_COPY, boundaryLine, type ToolReview } from '@/trust';
import { browserSandboxRefused, deadlineWords, panelSnapshot, type PolicyCard } from '@/data';
import type { useWorkspace } from '@/workspace-context';

type Workspace = ReturnType<typeof useWorkspace>;

export function toolProvenanceLine(review: ToolReview): string {
  const counts = new Map<string, number>();
  for (const name of review.read.names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const privateData =
    review.read.private || review.capabilityOffer?.dataClass === 'private' || review.write;
  if (!counts.size) return TRUST_COPY.dataClass(privateData ? 'private' : 'public');
  return `Read: ${[...counts]
    .slice(0, 3)
    .map(([name, count]) => `${name} ${count}`)
    .join(' · ')} · ${privateData ? 'Private' : 'Public'}`;
}

export function toolCrossing(review: ToolReview): string {
  const offer = review.capabilityOffer;
  if (!offer) return TOOL_COPY.crossing(review.tool, review.destination, review.words);
  return review.grant
    ? TOOL_COPY.granted(review.grant, TRUST_COPY.destination(offer))
    : TRUST_COPY.crossing(offer);
}

export function toolHeading(bot: string, review: ToolReview) {
  const offer = review.capabilityOffer;
  if (review.title && review.words)
    return {
      eyebrow: TOOL_COPY.eyebrow(bot, null, review.tool, review.words),
      title: review.title,
    };
  if (offer) return { eyebrow: TRUST_COPY.eyebrow(bot, offer), title: TRUST_COPY.title(offer) };
  return {
    eyebrow: TOOL_COPY.eyebrow(bot, review.destination, review.tool, review.words),
    title: TOOL_COPY.title(review.tool, review.destination, review.words),
  };
}

export function toolBoundary(
  state: Workspace['state'],
  bot: Workspace['bot'],
  review: ToolReview,
): string | null {
  return review.tool === 'cloud_action' &&
    !!bot &&
    browserSandboxRefused(panelSnapshot(state).cloud, bot.id)
    ? boundaryLine('sandbox-refused', '')
    : null;
}

export function toolFooter(
  review: ToolReview,
  deadline: PolicyCard['deadline'],
  zone: Parameters<typeof deadlineWords>[1],
): string {
  if (review.grantOnly) return TOOL_COPY.egressFooter;
  const lead = review.write ? TOOL_COPY.writeFooter : TOOL_COPY.footer;
  return `${lead} Valid until ${deadlineWords(deadline, zone) ?? 'the reply ends'}.`;
}
