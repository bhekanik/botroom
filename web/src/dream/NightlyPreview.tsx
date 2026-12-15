import type { DreamAllPreview } from '../../../contracts/generated/api-types.generated.ts';
import { Face, useWorkspace } from '@/workspace-context';

function zoned(at: number, zone: string): string {
  try {
    return new Date(at).toLocaleString(undefined, {
      timeZone: zone,
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return new Date(at).toLocaleString(undefined, {
      timeZone: 'UTC',
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }
}

export function NightlyPreview({ preview }: { preview: DreamAllPreview }) {
  const { state } = useWorkspace();
  const bots = new Map(state.bots.map((bot) => [bot.id, bot.name]));
  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-[10px] bg-accent/60 px-3 py-2.5 text-sm"
    >
      <p className="font-medium">
        {preview.spec.time} · {preview.spec.timezone}
      </p>
      <ul className="tabular flex flex-col gap-0.5 text-muted-foreground">
        {preview.occurrences.map((at) => (
          <li key={at}>{zoned(at, preview.spec.timezone)}</li>
        ))}
      </ul>
      <ul
        aria-label="Bots included"
        className="flex flex-col gap-1.5 border-t border-border/70 pt-2"
      >
        {preview.bots.map((entry) => {
          const name = bots.get(entry.botId);
          return (
            <li key={entry.botId} className="flex items-center gap-2">
              <Face botId={entry.botId} size={20} decorative className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{name ?? 'Removed bot'}</span>
              <span className="tabular shrink-0 text-muted-foreground">
                {entry.eligible
                  ? `reads ${entry.chats} ${entry.chats === 1 ? 'chat' : 'chats'}`
                  : 'no conversation yet, left out'}
              </span>
            </li>
          );
        })}
      </ul>
      {preview.limits && <p className="text-xs text-muted-foreground">{preview.limits}</p>}
    </div>
  );
}
