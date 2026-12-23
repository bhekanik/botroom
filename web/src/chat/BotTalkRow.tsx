import { useId, useState } from 'react';
import { ArrowUpRight, ChevronDown, MessagesSquare } from 'lucide-react';
import type { BotExchange, Row } from '@/transcript';
import { Face, useWorkspace } from '@/workspace-context';
import { Button } from '@/components/ui/button';

const STATUS: Record<BotExchange['status'], string> = {
  pending: 'Queued',
  running: 'Waiting for a reply',
  completed: 'Replied',
  failed: 'Could not complete the exchange',
  cancelled: 'Stopped',
  sent: 'Sent',
};

export function BotTalkRow({ row }: { row: Extract<Row, { kind: 'bot-talk' }> }) {
  const { openChat } = useWorkspace();
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const { bots, heading } = summarizeExchanges(row.exchanges);
  const details = bots.length > 0;
  return (
    <div className="mx-auto w-full max-w-lg px-2 py-1.5" data-bot-talk data-row-key={row.key}>
      <div className="flex justify-center">
        {details ? (
          <Button
            aria-expanded={open}
            aria-controls={contentId}
            onClick={() => setOpen((previous) => !previous)}
            variant="ghost"
            className="h-auto min-h-8 min-w-0 gap-2 rounded-lg px-2.5 py-1 justify-start text-left font-normal"
          >
            <span aria-hidden="true" className="flex shrink-0 -space-x-1">
              {bots.slice(0, 3).map(({ id: botId }) => (
                <Face key={botId} botId={botId} size={18} state="idle" paused decorative />
              ))}
            </span>
            <span className="min-w-0 wrap-break-word">{heading}</span>
            <ChevronDown
              aria-hidden="true"
              className={`size-3.5 shrink-0 ${open ? 'rotate-180' : ''}`}
            />
          </Button>
        ) : (
          <p className="flex min-h-8 items-center gap-2 px-2.5 py-1 text-sm text-muted-foreground">
            <MessagesSquare aria-hidden="true" className="size-3.5 shrink-0" />
            {heading}
          </p>
        )}
      </div>
      {details && (
        <div id={contentId} hidden={!open} className="mt-1 rounded-lg border border-border/70">
          {open && (
            <ul className="divide-y divide-border/70 text-sm">
              {row.exchanges.map(({ bot, chatId, count, id, request, reply, status }) => (
                <li key={id} className="space-y-2.5 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span className="flex min-w-0 items-center gap-2 font-medium wrap-break-word">
                      {bot && <Face botId={bot.id} size={18} state="idle" paused decorative />}
                      {bot?.name ?? 'Teammate'}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {status === 'completed' && count === 1 ? 'No text reply' : STATUS[status]}
                    </span>
                  </div>
                  {request && (
                    <ExchangeText label={count ? 'Request' : 'Attempted request'} text={request} />
                  )}
                  {reply && <ExchangeText label="Reply" text={reply} />}
                  {bot && chatId && (
                    <Button
                      variant="quiet"
                      className="min-h-7 text-xs font-medium"
                      onClick={() => openChat(bot.id, chatId)}
                    >
                      Open teammate chat <ArrowUpRight aria-hidden="true" className="size-3" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function summarizeExchanges(exchanges: readonly BotExchange[]) {
  const bots = [...new Map(exchanges.flatMap(({ bot }) => (bot ? [[bot.id, bot]] : []))).values()];
  const unnamed = exchanges.some(({ bot }) => !bot);
  const count = exchanges.reduce((total, exchange) => total + exchange.count, 0);
  const who = unnamed
    ? bots.length > 0 || exchanges.length > 1
      ? 'teammates'
      : 'a teammate'
    : bots.length === 1
      ? bots[0]!.name
      : `${bots.length} bots`;
  const heading = count
    ? `${count} ${count === 1 ? 'message' : 'messages'} with ${who}`
    : exchanges.some(({ status }) => status === 'running')
      ? `Talking to ${who}`
      : `Tried to reach ${who}`;
  return { bots, heading };
}

function ExchangeText({ label, text }: { label: string; text: string }) {
  return (
    <div className="space-y-1 border-l border-border pl-3">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="wrap-break-word whitespace-pre-wrap">{text}</p>
    </div>
  );
}
