import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Phone } from 'lucide-react';
import { errorMessage, readBotCall, type CallRead } from '@/data';
import { Button } from '@/components/ui/button';

function formatCallDuration(seconds: number | null | undefined): string | null {
  if (!seconds || seconds <= 0) return null;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function formatTurnStamp(at: number): string {
  if (!at || !Number.isFinite(at)) return '';
  return new Date(at).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function CallTranscriptBody({
  callId,
  botName,
  data,
}: {
  callId: string;
  botName: string;
  data: CallRead;
}) {
  const turns = data.transcript ?? [];
  const duration = formatCallDuration(data.call.durationSec);
  const engine = data.call.engine;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 border-b border-border/70 pb-1.5 text-muted-foreground tabular-nums">
        <span>
          {turns.length} {turns.length === 1 ? 'turn' : 'turns'}
        </span>
        {duration && <span>· {duration}</span>}
        {engine && <span>· {engine}</span>}
      </div>
      {turns.length === 0 ? (
        <p className="text-muted-foreground">No saved transcript was recorded for this call.</p>
      ) : (
        <div className="flex max-h-64 flex-col gap-2 overflow-y-auto pr-1">
          {turns.map((turn) => (
            <div
              key={`${callId}-${turn.role}-${turn.at}-${turn.text.slice(0, 24)}`}
              className="leading-relaxed"
            >
              <span className="font-medium text-foreground">
                {turn.role === 'user' ? 'You' : botName}
              </span>
              {turn.at > 0 && (
                <span className="ml-1.5 text-[11px] text-muted-foreground tabular-nums">
                  {formatTurnStamp(turn.at)}
                </span>
              )}
              <p className="mt-0.5 text-foreground/90 whitespace-pre-wrap break-words">
                {turn.text}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CallTranscriptDisclosure({ callId, botName }: { callId: string; botName: string }) {
  const [open, setOpen] = useState(false);
  const detail = useQuery({
    queryKey: ['call-transcript', callId],
    queryFn: () => readBotCall(callId),
    enabled: open,
    retry: false,
  });

  return (
    <div className="mb-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/60 px-2.5 py-0.5 text-xs font-medium text-foreground">
          <Phone aria-hidden className="size-3 text-muted-foreground" strokeWidth={1.75} />
          Call summary
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="h-7 rounded-full px-2.5 text-xs text-muted-foreground hover:text-foreground"
        >
          {open ? (
            <>
              Hide transcript
              <ChevronUp aria-hidden className="size-3.5" />
            </>
          ) : (
            <>
              View transcript
              <ChevronDown aria-hidden className="size-3.5" />
            </>
          )}
        </Button>
      </div>
      {open && (
        <div
          role="region"
          aria-label="Call transcript"
          className="mt-2 rounded-lg border border-border bg-card/70 p-3 text-xs"
        >
          {detail.isLoading && <p className="text-muted-foreground">Loading call transcript…</p>}
          {detail.isError && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-destructive">{errorMessage(detail.error)}</p>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => void detail.refetch()}
              >
                Try again
              </Button>
            </div>
          )}
          {detail.isSuccess && (
            <CallTranscriptBody callId={callId} botName={botName} data={detail.data} />
          )}
        </div>
      )}
    </div>
  );
}

export function CallSummaryBanner({
  live,
  callId,
  botName,
}: {
  live?: boolean;
  callId?: string;
  botName: string;
}) {
  if (live || !callId) return null;
  return <CallTranscriptDisclosure callId={callId} botName={botName} />;
}
