import { AnimatePresence, domAnimation, LazyMotion, useIsPresent } from 'motion/react';
import * as m from 'motion/react-m';
import { drafts, composerKey, panelSnapshot } from '@/data';
import { prefersReducedMotion } from '@/decision-cards';
import { canStopChat } from '@/transcript';
import { Face, useWorkspace } from '@/workspace-context';
import { starters } from './starters';
import { Button } from '@/components/ui/button';

export function EmptyChat({ visible }: { visible: boolean }) {
  return (
    <LazyMotion features={domAnimation}>
      <AnimatePresence initial={false}>{visible && <Greeting />}</AnimatePresence>
    </LazyMotion>
  );
}

function Greeting() {
  const present = useIsPresent();
  const reduced = prefersReducedMotion();
  const hidden = reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.94 };
  return (
    <div className={present ? undefined : 'h-0'} inert={!present}>
      <m.div
        className="flex flex-col items-center justify-center px-4 pt-20 pb-10 text-center"
        initial={hidden}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={hidden}
        transition={{ duration: reduced ? 0.08 : present ? 0.14 : 0.1, ease: [0.2, 0.8, 0.2, 1] }}
      >
        <Starters />
      </m.div>
    </div>
  );
}

function Starters() {
  const { state, bot, chat, chatId } = useWorkspace();
  if (!bot) return null;
  const greetingInProgress = canStopChat(chat, state) || bot.activity?.state === 'working';
  if (greetingInProgress) {
    return (
      <>
        <Face botId={bot.id} size={140} greet />
        <h2 className="mt-6 text-xl font-semibold tracking-tight">{bot.name} is getting ready…</h2>
        <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">
          You can wait for its greeting or type your first request below right away.
        </p>
      </>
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
    <>
      <Face botId={bot.id} size={160} greet />
      <h2 className="mt-7 text-2xl font-semibold tracking-tight">What should {bot.name} do?</h2>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {chips.map((starter) => (
          <Button
            key={starter.label}
            onClick={() => fill(starter.prompt)}
            variant="outline"
            size="lg"
            className="rounded-full"
          >
            {starter.label}
          </Button>
        ))}
      </div>
    </>
  );
}
