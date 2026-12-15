import type { Bot } from '@/data';
import { otherPeople, shareBot } from './sharing';
import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import { Face } from '@/workspace-context';
import { ShareDialog } from './ShareDialog';

export function ShareBotDialog({
  bot,
  open,
  onOpenChange,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { state, refresh } = useWorkspace();
  const toast = useToast();
  const shared = bot.access?.sharedWith.map((s) => s.key) ?? [];
  return (
    <ShareDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Share ${bot.name}`}
      subtitle={
        shared.length
          ? `${bot.name} is shared. Turn someone off to take it back.`
          : `${bot.name} is private to you until you share it.`
      }
      face={<Face botId={bot.id} size={56} decorative />}
      people={otherPeople(state)}
      sharedWith={shared}
      gets={(name) => [
        `${name}’s own chats with ${bot.name}`,
        `${bot.name} in groups ${name} is in`,
        `${bot.name}’s name, face and job`,
      ]}
      keeps={[`What ${bot.name} learnt in your chats`, 'Its settings and model', 'Your computers']}
      note={(name) =>
        `When ${name} asks ${bot.name} for something, it runs on ${name}’s computers and models key. ${name}’s chats with ${bot.name} are private to ${name}.`
      }
      onShare={async (person, value) => {
        await shareBot(bot.id, person, value);
        await refresh();
        const name = state.people.find((p) => p.key === person)?.name ?? 'them';
        toast.show(
          value ? `Shared ${bot.name} with ${name}` : `Stopped sharing ${bot.name} with ${name}`,
        );
      }}
    />
  );
}
