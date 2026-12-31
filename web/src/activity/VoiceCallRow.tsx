import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Phone } from 'lucide-react';
import { errorMessage, readBotCall, type CallRecord } from '@/data';
import { Button } from '@/components/ui/button';

function formatCallDuration(seconds: number): string {
  if (seconds <= 0) return '0s';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function callSummaryLabel(call: CallRecord): string {
  const trigger =
    call.trigger === 'user_call'
      ? 'Outgoing'
      : call.trigger === 'schedule'
        ? 'Scheduled'
        : call.trigger === 'urgent'
          ? 'Urgent'
          : 'Callback';
  const secs =
    call.durationSec ??
    (call.answeredAt && call.endedAt
      ? Math.max(1, Math.round((call.endedAt - call.answeredAt) / 1000))
      : null);
  const duration = secs ? ` · ${formatCallDuration(secs)}` : '';
  const status =
    call.status === 'ended' && !call.answeredAt
      ? call.endReason === 'declined'
        ? ' · Declined'
        : ' · Missed'
      : '';
  return `${trigger}${duration}${status}`;
}

function VoiceCallTranscriptPanel({ call }: { call: CallRecord }) {
  const [expanded, setExpanded] = useState(false);
  const detail = useQuery({
    queryKey: ['call-transcript', call.id],
    queryFn: () => readBotCall(call.id),
    enabled: expanded,
    retry: false,
  });

  const turns = detail.data?.transcript ?? [];
  const turnCount = call.turnCount ?? turns.length;
  const toggleLabel = expanded
    ? 'Hide transcript'
    : `Show transcript${turnCount > 0 ? ` (${turnCount} ${turnCount === 1 ? 'turn' : 'turns'})` : ''}`;

  return (
    <div>
      <Button
        type="button"
        variant="link"
        aria-expanded={expanded}
        className="h-auto p-0 text-xs text-foreground hover:text-foreground/80"
        onClick={() => setExpanded((prev) => !prev)}
      >
        {toggleLabel}
      </Button>
      {expanded && (
        <div className="mt-2 flex flex-col gap-1.5 rounded-md border border-border/60 bg-background/60 p-2.5 text-xs">
          {detail.isLoading && <p className="text-muted-foreground">Loading transcript…</p>}
          {detail.isError && (
            <div className="flex items-center justify-between gap-2">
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
          {detail.isSuccess && turns.length === 0 && (
            <p className="text-muted-foreground">No transcript turns recorded.</p>
          )}
          {detail.isSuccess &&
            turns.map((turn) => (
              <div key={`${call.id}-${turn.role}-${turn.at}-${turn.text.slice(0, 24)}`}>
                <span className="font-medium text-foreground">
                  {turn.role === 'user' ? 'You' : call.botName || 'Assistant'}:{' '}
                </span>
                <span className="text-muted-foreground">{turn.text}</span>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

export function VoiceCallRow({ call, showBotName }: { call: CallRecord; showBotName: boolean }) {
  const createdLabel = new Date(call.createdAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const metaParts = [
    showBotName && call.botName ? call.botName : null,
    call.reason || null,
    createdLabel,
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-1.5 px-4 py-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-foreground">
            <Phone aria-hidden className="size-3.5 text-muted-foreground" />
            <span>{callSummaryLabel(call)}</span>
            {call.engine && (
              <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-normal text-muted-foreground">
                {call.engine}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">{metaParts.join(' · ')}</p>
        </div>
      </div>
      {call.hasTranscript && <VoiceCallTranscriptPanel call={call} />}
    </div>
  );
}
