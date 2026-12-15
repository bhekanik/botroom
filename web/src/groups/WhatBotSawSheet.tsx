import { Check, X } from 'lucide-react';
import { SheetSection } from '@/chat';
import { ApiError, dateInfo, useGroupWindow } from '@/data';
import { PanelSheet } from '@/forms';
import { useWorkspace } from '@/workspace-context';
import type { GroupWindowView } from '../../../contracts/generated/api-types.generated.ts';

type WindowMessage = GroupWindowView['shown'][number];

function Line({
  message,
  botName,
  zone,
  clip,
}: {
  message: WindowMessage;
  botName: string;
  zone: string | null;
  clip?: boolean;
}) {
  const day = dateInfo(message.at, zone);
  const when = day ? `${day.label}, ${day.time}` : '';
  if (message.kind === 'system')
    return (
      <li className="py-2.5 text-sm text-muted-foreground">
        {message.text}
        <span className="tabular text-xs"> · {when}</span>
      </li>
    );
  return (
    <li className="flex flex-col gap-0.5 py-2.5">
      <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">
          {message.kind === 'bot' ? `${message.author} (bot)` : message.author}
        </span>
        <span className="tabular">{when}</span>
        {message.toBot && <span>Asked {botName}</span>}
      </p>
      <p className={clip ? 'truncate text-sm' : 'text-sm break-words whitespace-pre-wrap'}>
        {message.text}
      </p>
    </li>
  );
}

function Marks({
  items,
  kept,
}: {
  items: readonly { id: string; label: string }[];
  kept: boolean;
}) {
  const Icon = kept ? Check : X;
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {items.map((item) => (
        <li key={item.id} className="flex items-start gap-2">
          <Icon
            aria-hidden
            className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
            strokeWidth={2}
          />
          <span className="min-w-0 flex-1 break-words">{item.label}</span>
        </li>
      ))}
    </ul>
  );
}

function WhatBotSawError({
  error,
  fetching,
  onRetry,
}: {
  error: unknown;
  fetching: boolean;
  onRetry: () => void;
}) {
  if (error instanceof ApiError && error.status === 404) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        Nothing was saved for this reply.
      </p>
    );
  }
  return (
    <div role="alert" className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
      <p>Couldn’t load what it saw.</p>
      <button
        type="button"
        disabled={fetching}
        onClick={onRetry}
        className="font-medium text-foreground underline underline-offset-2 hover:text-foreground/80 disabled:opacity-50"
      >
        {fetching ? 'Trying again…' : 'Try again'}
      </button>
    </div>
  );
}

function WhatBotSawBody({ data, zone }: { data: GroupWindowView; zone: string | null }) {
  const note =
    data.leftOutCount > 0
      ? `${data.total} messages in range. ${data.shown.length} shown to ${data.botName}, ${data.leftOutCount} left out.`
      : `${data.total} messages in range. All shown to ${data.botName}.`;
  return (
    <>
      <p className="text-xs text-muted-foreground">{note}</p>
      <SheetSection title="Messages it was given">
        <ol
          aria-label="Messages given"
          className="flex flex-col divide-y divide-border/70 border-y border-border/70"
        >
          {data.shown.map((message) => (
            <Line key={message.id} message={message} botName={data.botName} zone={zone} />
          ))}
        </ol>
      </SheetSection>
      {data.leftOutCount > 0 && (
        <SheetSection title="Left out">
          <ol
            aria-label="Messages left out"
            className="flex flex-col divide-y divide-border/70 border-y border-border/70"
          >
            {data.leftOut.map((message) => (
              <Line key={message.id} message={message} botName={data.botName} zone={zone} clip />
            ))}
          </ol>
          {data.leftOutCount > data.leftOut.length && (
            <p className="pt-2 text-xs text-muted-foreground">
              And {data.leftOutCount - data.leftOut.length} earlier.
            </p>
          )}
        </SheetSection>
      )}
      <SheetSection title="Its own memory here">
        <p className="mb-1.5 text-xs text-muted-foreground">
          Notes everyone in this group can see.
        </p>
        {data.memory.allowed.length ? (
          <Marks
            kept
            items={data.memory.allowed.map((noteItem) => ({
              id: noteItem.id,
              label: noteItem.title,
            }))}
          />
        ) : (
          <p className="text-sm text-muted-foreground">It had none to use.</p>
        )}
        <p className="mt-3 mb-1.5 text-xs text-muted-foreground">Never loaded in a group.</p>
        <Marks kept={false} items={data.memory.withheld.map((label) => ({ id: label, label }))} />
      </SheetSection>
    </>
  );
}

export function WhatBotSawSheet({
  groupId,
  runId,
  onOpenChange,
}: {
  groupId: string;
  runId: string;
  onOpenChange: (open: boolean) => void;
}) {
  const { state } = useWorkspace();
  const zone = state.settings.timezone;
  const view = useGroupWindow(groupId, runId, true);
  const data = view.data;
  return (
    <PanelSheet
      open
      onOpenChange={onOpenChange}
      title="What this bot saw"
      description={
        data
          ? `What ${data.botName} was given for this reply${data.askedBy ? `, asked by ${data.askedBy}` : ''}.`
          : 'What this bot was given for this reply.'
      }
    >
      {view.isError ? (
        <WhatBotSawError
          error={view.error}
          fetching={view.isFetching}
          onRetry={() => void view.refetch()}
        />
      ) : !data ? (
        <p role="status" className="text-sm text-muted-foreground">
          Reading what it was given.
        </p>
      ) : (
        <WhatBotSawBody data={data} zone={zone} />
      )}
    </PanelSheet>
  );
}
