import { useState } from 'react';
import { DismissButton } from '@/components';
import { useAction } from '@/forms';
import { ApiError, newRequestId, sendFate, sendMessage, type Bot } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { findBotTemplate } from '../../../contracts/display/bot-library';
import type { Starter } from './starters';
import { Button } from '@/components/ui/button';

function quickRepliesFor(bot: Pick<Bot, 'name'>): readonly Starter[] {
  const template = findBotTemplate(bot.name);
  if (!template) return [];
  if (template.id === 'pa') return template.starterPrompts;
  const firstConnection = template.recommendedConnections[0];
  const connectChip =
    firstConnection &&
    !template.starterPrompts.some((item) =>
      item.label.toLowerCase().includes(firstConnection.tool.toLowerCase()),
    )
      ? [
          {
            label: `Connect ${firstConnection.tool}`,
            prompt: `Help me connect ${firstConnection.tool} so you can ${firstConnection.benefit} by ${firstConnection.how}.`,
          },
        ]
      : [];
  return [...connectChip, ...template.starterPrompts].slice(0, 3);
}

export function GreetingQuickReplies({
  bot,
  chatId,
}: {
  bot: Pick<Bot, 'id' | 'name'>;
  chatId: string;
}) {
  const { refresh } = useWorkspace();
  const send = useAction();
  const [failed, setFailed] = useState<{
    reply: Starter;
    requestId: string;
  } | null>(null);
  const [sent, setSent] = useState(false);
  const replies = quickRepliesFor(bot);
  if (!replies.length || sent) return null;

  function pick(reply: Starter) {
    void send.run(reply.label, async () => {
      const attempt =
        failed?.reply.label === reply.label ? failed : { reply, requestId: newRequestId() };
      const { requestId } = attempt;
      try {
        await sendMessage({ chatId, content: attempt.reply.prompt, requestId });
      } catch (error) {
        if (error instanceof ApiError && error.outcome === 'not_accepted') {
          setFailed({ reply, requestId: newRequestId() });
          throw error;
        }
        if ((await sendFate(requestId)) !== 'landed') {
          setFailed(attempt);
          throw new Error('Couldn’t confirm whether your reply arrived.');
        }
      }
      setSent(true);
      void refresh();
    });
  }

  return (
    <div
      role="group"
      aria-label={`Quick replies for ${bot.name}`}
      className="mt-3 flex flex-wrap gap-2 pl-0.5"
    >
      {send.error && failed && (
        <div className="flex w-full flex-wrap items-center gap-2 text-sm">
          <span role="alert">{send.error}</span>
          <Button variant="link" className="min-h-10" onClick={() => pick(failed.reply)}>
            Try again
          </Button>
          <DismissButton label="Dismiss this problem" onClick={() => send.setError(null)} />
        </div>
      )}
      {replies.map((reply) => (
        <Button
          key={reply.label}
          disabled={!!send.pending}
          onClick={() => pick(reply)}
          variant="outline"
          size="lg"
          className="rounded-full bg-card"
        >
          {send.pending === reply.label ? 'Sending…' : reply.label}
        </Button>
      ))}
    </div>
  );
}
