import { Face, useWorkspace } from '@/workspace-context';
import { Empty, EmptyTitle, EmptyDescription } from '@/components/ui/empty';

export function Invitation() {
  const { state } = useWorkspace();
  const bot = state.bots[0];
  return (
    <Empty className="gap-3 py-16 px-0">
      {bot && <Face botId={bot.id} size={96} decorative className="size-24" />}
      <EmptyTitle className="text-lg font-semibold">What are you looking for?</EmptyTitle>
      <EmptyDescription className="max-w-[44ch]">
        Type a few words. Search reads what you and your bots said, decided and made.
      </EmptyDescription>
    </Empty>
  );
}
