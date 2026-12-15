import { drafts, composerKey, panelSnapshot } from '@/data';
import { canStopChat } from '@/transcript';
import { Face, useWorkspace } from '@/workspace-context';
import { starters } from './starters';

export function EmptyChat() {
  const { state, bot, chat, chatId } = useWorkspace();
  if (!bot) return null;
  const greetingInProgress = canStopChat(chat, state) || bot.activity?.state === 'working';
  if (greetingInProgress) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center px-4 pt-20 pb-10 text-center">
        <Face botId={bot.id} size={140} greet />
        <h2 className="mt-6 text-xl font-semibold tracking-tight">{bot.name} is getting ready…</h2>
        <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">
          You can wait for its greeting or type your first request below right away.
        </p>
      </div>
    );
  }
  const chips = starters(bot, panelSnapshot(state).work);
  const fill = (prompt: string) => {
    drafts.set(composerKey(chatId ?? bot.id), prompt);
    requestAnimationFrame(() => {
      const field = document.getElementById('composer-message') as HTMLTextAreaElement | null;
      field?.focus();
      field?.setSelectionRange(prompt.length, prompt.length);
    });
  };
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-4 pt-20 pb-10 text-center">
      <Face botId={bot.id} size={160} greet />
      <h2 className="mt-7 text-2xl font-semibold tracking-tight">What should {bot.name} do?</h2>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {chips.map((starter) => (
          <button
            key={starter.label}
            type="button"
            onClick={() => fill(starter.prompt)}
            className="h-9 rounded-full border border-input px-4 text-sm text-foreground transition-colors duration-[120ms] hover:bg-accent"
          >
            {starter.label}
          </button>
        ))}
      </div>
    </div>
  );
}
