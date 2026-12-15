import type { ShellReview } from '@/trust';
import { viewerIsOwner } from '@/data';
import { ownsBot } from '@/sharing';
import type { useWorkspace } from '@/workspace-context';

type Workspace = ReturnType<typeof useWorkspace>;

const exactLine = (command: string) => command.length <= 500 && !/[\r\n]/.test(command);

export function shellStanding(
  state: Workspace['state'],
  bot: Workspace['bot'],
  review: ShellReview,
) {
  const owner =
    !!review.computerId && state.workers.some((worker) => worker.id === review.computerId);
  const offer = review.capabilityOffer;
  const canRemember =
    owner && review.rememberable && viewerIsOwner(state) && !offer && exactLine(review.command);
  const canGrant = owner && !!offer && offer.expiries.length > 0 && !!bot && ownsBot(state, bot);
  return { owner, offer, canRemember, canGrant };
}
