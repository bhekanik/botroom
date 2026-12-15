import { sensitive } from '../trust/index.ts';
import { ABOUT_YOU_LIMITS } from './about-you.ts';
import type { AboutYou } from './about-you.ts';
import type { MemoryProposals } from './memory-proposals.ts';

export type HelperProposalInput = { kind: string; change: string; source: string };
export type HelperProposalOwner = { botId: string; account: string; askingChatId: string };

export function helperProfileProposals({
  proposals,
  aboutYou,
}: {
  proposals: Pick<MemoryProposals, 'addFromHelper'>;
  aboutYou: Pick<AboutYou, 'applies'>;
}) {
  return (owner: HelperProposalOwner, items: HelperProposalInput[]): void => {
    if (!aboutYou.applies(owner.askingChatId, owner.account).used) return;
    for (const item of items) {
      const text = item.change.replace(/\s+/g, ' ').trim();
      if (
        item.kind !== 'profile' ||
        !text ||
        text.length > ABOUT_YOU_LIMITS.text ||
        sensitive(text)
      )
        continue;
      proposals.addFromHelper(owner.botId, owner.account, {
        text,
        category: 'other',
        quote: item.source,
        source: { chatId: owner.askingChatId, entryId: item.source },
      });
    }
  };
}
