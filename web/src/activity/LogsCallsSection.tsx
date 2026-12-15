import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Headphones,
  MessageSquarePlus,
  Phone,
  PhoneCall,
  PhoneForwarded,
  PhoneOff,
  RefreshCw,
  VolumeX,
} from 'lucide-react';
import {
  controlOutboundCall,
  errorMessage,
  listBotCalls,
  listOutboundCalls,
  refreshOutboundCall,
  type Bot,
  type CallRecord,
  type OutboundCallRecord,
} from '@/data';
import { Group, InlineError, Row, quietButton } from '@/forms';
import { startLiveListen, type LiveListenHandle, type LiveListenState } from '@/voice';

function formatDuration(seconds: number): string {
  if (seconds <= 0) return '0s';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function statusLabel(status: OutboundCallRecord['status']): string {
  if (status === 'dialing') return 'Dialing…';
  if (status === 'in_progress') return 'Live now';
  if (status === 'failed') return 'Failed';
  return 'Completed';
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
  const duration =
    call.answeredAt && call.endedAt
      ? ` · ${Math.max(1, Math.round((call.endedAt - call.answeredAt) / 1000))}s`
      : '';
  const status =
    call.status === 'ended' && !call.answeredAt
      ? call.endReason === 'declined'
        ? ' · Declined'
        : ' · Missed'
      : '';
  return `${trigger}${duration}${status}`;
}

function ActiveCallControls({
  call,
  busy,
  listening,
  listenState,
  onToggleListen,
  onControl,
  onWhisper,
}: {
  call: OutboundCallRecord;
  busy: boolean;
  listening: boolean;
  listenState: LiveListenState | null;
  onToggleListen: () => void;
  onControl: (action: 'hangup' | 'transfer') => void;
  onWhisper: (message: string) => Promise<void>;
}) {
  const [whisperOpen, setWhisperOpen] = useState(false);
  const [whisperText, setWhisperText] = useState('');

  async function submitWhisper() {
    if (!whisperText.trim()) return;
    await onWhisper(whisperText.trim());
    setWhisperText('');
    setWhisperOpen(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          className={
            listening
              ? 'inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90'
              : quietButton
          }
          disabled={!call.listenReady && !listening}
          onClick={onToggleListen}
          title={
            call.listenReady
              ? 'Stream both sides of this call live'
              : 'Live listen requires Vapi in Settings → Tools → Phone'
          }
        >
          {listening ? (
            <VolumeX aria-hidden className="size-3.5" />
          ) : (
            <Headphones aria-hidden className="size-3.5" />
          )}
          {listening
            ? listenState === 'connecting'
              ? 'Connecting…'
              : 'Stop listening'
            : 'Listen live'}
        </button>
        <button
          type="button"
          className={quietButton}
          disabled={busy || !call.takeoverReady}
          onClick={() => onControl('transfer')}
          title={
            call.takeoverReady
              ? 'Transfer this live call to your mobile'
              : 'Instant takeover requires Vapi in Settings → Tools → Phone'
          }
        >
          <PhoneForwarded aria-hidden className="size-3.5" />
          Take over
        </button>
        <button
          type="button"
          className={quietButton}
          disabled={busy || !call.steerReady}
          onClick={() => setWhisperOpen((prev) => !prev)}
          title={
            call.steerReady
              ? 'Whisper a silent instruction to your bot mid-call'
              : 'Mid-call whisper requires Vapi in Settings → Tools → Phone'
          }
        >
          <MessageSquarePlus aria-hidden className="size-3.5" />
          Whisper
        </button>
        <button
          type="button"
          className={quietButton}
          disabled={busy || !call.takeoverReady}
          onClick={() => onControl('hangup')}
        >
          <PhoneOff aria-hidden className="size-3.5" />
          Hang up
        </button>
      </div>
      {whisperOpen && call.steerReady && (
        <div className="flex flex-col gap-1">
          <label
            htmlFor={`whisper-${call.id}`}
            className="text-xs font-medium text-muted-foreground"
          >
            Silent whisper to your bot
          </label>
          <div className="flex items-center gap-1.5">
            <input
              id={`whisper-${call.id}`}
              type="text"
              value={whisperText}
              onChange={(e) => setWhisperText(e.target.value)}
              placeholder="Tell your bot what to say or ask next…"
              disabled={busy}
              className="min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 py-1 text-sm text-foreground outline-none focus:border-primary"
            />
            <button
              type="button"
              className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
              disabled={busy || !whisperText.trim()}
              onClick={() => void submitWhisper()}
            >
              Send
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function OutboundCallRow({
  call,
  botName,
  busy,
  listening,
  listenState,
  onToggleListen,
  onRefresh,
  onControl,
  onWhisper,
}: {
  call: OutboundCallRecord;
  botName?: string;
  busy: boolean;
  listening: boolean;
  listenState: LiveListenState | null;
  onToggleListen: () => void;
  onRefresh: () => void;
  onControl: (action: 'hangup' | 'transfer') => void;
  onWhisper: (message: string) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const active = call.status === 'dialing' || call.status === 'in_progress';

  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <PhoneCall aria-hidden className="size-3.5 text-muted-foreground" />
            <span className="text-sm font-medium text-foreground">{call.calleeName}</span>
            <span className="text-xs text-muted-foreground">{call.toNumber}</span>
            {botName && <span className="text-xs text-muted-foreground">· {botName}</span>}
            <span
              className={
                active
                  ? 'rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary'
                  : 'rounded-full bg-accent px-2 py-0.5 text-xs text-muted-foreground'
              }
            >
              {statusLabel(call.status)}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{call.goal}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {call.provider} · {formatDuration(call.durationSec)}
            {call.canCommit ? ' · May commit' : ' · Inquire only'}
          </p>
          {call.error && <p className="mt-1 text-xs text-destructive">{call.error}</p>}
        </div>
        {active && (
          <button
            type="button"
            className={quietButton}
            disabled={busy}
            onClick={onRefresh}
            aria-label="Refresh call status"
          >
            <RefreshCw aria-hidden className="size-3.5" />
          </button>
        )}
      </div>

      {active && (
        <ActiveCallControls
          call={call}
          busy={busy}
          listening={listening}
          listenState={listenState}
          onToggleListen={onToggleListen}
          onControl={onControl}
          onWhisper={onWhisper}
        />
      )}

      {call.transcript.length > 0 && (
        <div>
          <button
            type="button"
            className="text-xs font-medium text-foreground underline underline-offset-2 hover:text-foreground/80"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? 'Hide transcript' : `Show transcript (${call.transcript.length} turns)`}
          </button>
          {expanded && (
            <div className="mt-2 flex flex-col gap-1.5 rounded-md border border-border/60 bg-background/60 p-2.5 text-xs">
              {call.transcript.map((turn, idx) => (
                <div key={`${call.id}-${idx}`}>
                  <span className="font-medium text-foreground">{turn.speaker}: </span>
                  <span className="text-muted-foreground">{turn.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function LogsCallsSection({
  botId,
  bots,
  showEmpty,
}: {
  botId: string | null;
  bots: readonly Bot[];
  showEmpty: boolean;
}) {
  const [outbound, setOutbound] = useState<OutboundCallRecord[]>([]);
  const [voiceCalls, setVoiceCalls] = useState<(CallRecord & { botName?: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [listeningCallId, setListeningCallId] = useState<string | null>(null);
  const [listenState, setListenState] = useState<LiveListenState | null>(null);
  const listenHandle = useRef<LiveListenHandle | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const targetBots = botId ? bots.filter((b) => b.id === botId) : bots;
      const [outboundRes, voiceResults] = await Promise.all([
        listOutboundCalls(botId ?? undefined).catch(() => ({ calls: [] as OutboundCallRecord[] })),
        Promise.all(
          targetBots.map(async (b) => {
            const res = await listBotCalls(b.id).catch(() => ({ calls: [] as CallRecord[] }));
            return (Array.isArray(res?.calls) ? res.calls : []).map((call) => ({
              ...call,
              botName: b.name,
            }));
          }),
        ),
      ]);
      setOutbound(Array.isArray(outboundRes?.calls) ? outboundRes.calls : []);
      setVoiceCalls(voiceResults.flat().sort((a, b) => b.createdAt - a.createdAt));
    } catch (err) {
      setError(errorMessage(err, 'Could not load calls.'));
    } finally {
      setLoading(false);
    }
  }, [botId, bots]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    return () => {
      listenHandle.current?.stop();
      listenHandle.current = null;
    };
  }, []);

  function toggleListen(callId: string) {
    if (listeningCallId === callId) {
      listenHandle.current?.stop();
      listenHandle.current = null;
      setListeningCallId(null);
      setListenState(null);
      return;
    }
    listenHandle.current?.stop();
    setError(null);
    setNotice(null);
    setListeningCallId(callId);
    listenHandle.current = startLiveListen(callId, {
      onState: (state, detail) => {
        setListenState(state);
        if (state === 'error') {
          setError(detail || 'Live audio stream failed.');
          setListeningCallId(null);
        } else if (state === 'closed') {
          setListeningCallId(null);
          if (detail) setNotice(detail);
        }
      },
    });
  }

  async function runCallAction(
    fn: () => Promise<{ message?: string } | unknown>,
    fallbackNotice?: string,
  ) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = (await fn()) as { message?: string } | undefined;
      if (result?.message || fallbackNotice) setNotice(result?.message ?? fallbackNotice ?? null);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const botName = (id: string) => bots.find((b) => b.id === id)?.name;
  const empty = !loading && outbound.length === 0 && voiceCalls.length === 0;
  if (empty && !showEmpty && !error) return null;

  return (
    <div className="flex flex-col gap-5">
      <InlineError message={error} />
      {notice && <p className="px-1 text-sm text-muted-foreground">{notice}</p>}
      {outbound.length > 0 && (
        <Group title="Outbound phone calls" headingLevel="h2">
          {outbound.map((call) => (
            <OutboundCallRow
              key={call.id}
              call={call}
              botName={!botId ? botName(call.botId) : undefined}
              busy={busy}
              listening={listeningCallId === call.id}
              listenState={listeningCallId === call.id ? listenState : null}
              onToggleListen={() => toggleListen(call.id)}
              onRefresh={() => void runCallAction(() => refreshOutboundCall(call.id))}
              onControl={(action) =>
                void runCallAction(() => controlOutboundCall(call.id, { action }))
              }
              onWhisper={(message) =>
                runCallAction(() => controlOutboundCall(call.id, { action: 'steer', message }))
              }
            />
          ))}
        </Group>
      )}
      {(voiceCalls.length > 0 || (empty && showEmpty)) && (
        <Group title="Voice calls" headingLevel="h2">
          {voiceCalls.length > 0 ? (
            voiceCalls.slice(0, 20).map((call) => (
              <Row
                key={call.id}
                label={
                  <span className="inline-flex items-center gap-1.5">
                    <Phone aria-hidden className="size-3.5 text-muted-foreground" />
                    {callSummaryLabel(call)}
                  </span>
                }
                help={
                  <>
                    {!botId && call.botName ? `${call.botName} · ` : ''}
                    {call.reason ? `${call.reason} · ` : ''}
                    {new Date(call.createdAt).toLocaleString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </>
                }
              />
            ))
          ) : (
            <Row
              label="No calls yet"
              help="Voice calls and outbound phone calls appear here with their transcripts."
            />
          )}
        </Group>
      )}
    </div>
  );
}
