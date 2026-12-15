import { Face, useWorkspace } from '@/workspace-context';

export function Invitation() {
  const { state } = useWorkspace();
  const bot = state.bots[0];
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center">
      {bot && <Face botId={bot.id} size={96} decorative className="size-24" />}
      <p className="text-lg font-semibold">What are you looking for?</p>
      <p className="max-w-[44ch] text-sm text-muted-foreground">
        Type a few words. Search reads what you and your bots said, decided and made.
      </p>
    </div>
  );
}
