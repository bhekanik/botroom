import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Radio, RefreshCw, RotateCcw } from 'lucide-react';
import {
  errorMessage,
  newRequestId,
  readWebhookDeliveries,
  replayWebhookDelivery,
  setWebhookTestCapture,
  type WebhookDeliveryView,
  type WebhookTriggerView,
} from '@/data';
import { CopyButton, Mono, PanelSheet, Problem, quietButton } from '@/forms';

function formatTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function statusBadgeClass(status: WebhookDeliveryView['status']): string {
  if (status === 'delivered' || status === 'quiet')
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  if (status === 'failed') return 'bg-destructive/15 text-destructive';
  if (status === 'test_captured') return 'bg-sky-500/15 text-sky-700 dark:text-sky-300';
  return 'bg-muted text-muted-foreground';
}

export function WebhookDeliveriesSheet({
  trigger,
  open,
  onOpenChange,
}: {
  trigger: WebhookTriggerView | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const [problem, setProblem] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const isListening =
    trigger !== null && trigger.testCaptureUntil !== null && trigger.testCaptureUntil > Date.now();

  const { data, isFetching, refetch } = useQuery({
    queryKey: ['webhook-deliveries', trigger?.id ?? ''],
    queryFn: () => readWebhookDeliveries(trigger!.id),
    enabled: open && trigger !== null,
    refetchInterval: open && isListening ? 3000 : false,
  });

  const deliveries = data?.deliveries ?? [];

  async function toggleCapture() {
    if (!trigger) return;
    setProblem('');
    setCapturing(true);
    try {
      await setWebhookTestCapture(trigger.id, isListening ? 0 : 300);
      await qc.invalidateQueries({ queryKey: ['bot-webhooks', trigger.botId] });
      await refetch();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setCapturing(false);
    }
  }

  async function handleReplay(delivery: WebhookDeliveryView) {
    if (!trigger) return;
    setProblem('');
    setBusyId(delivery.id);
    try {
      await replayWebhookDelivery(delivery.id, newRequestId());
      await qc.invalidateQueries({ queryKey: ['webhook-deliveries', trigger.id] });
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <PanelSheet
      open={open}
      onOpenChange={onOpenChange}
      title={trigger ? `${trigger.label} deliveries` : 'Webhook deliveries'}
      description="Inspect incoming deliveries, filter outcomes, and test payloads. Sensitive auth headers are redacted."
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <button
            type="button"
            className={quietButton}
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            <RefreshCw aria-hidden className={`size-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button type="button" className={quietButton} onClick={() => onOpenChange(false)}>
            Close
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {trigger && (
          <div className="flex flex-col gap-2 rounded-[10px] border border-border/70 bg-muted/40 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">Endpoint URL</span>
              <CopyButton value={trigger.url} label="Copy URL" />
            </div>
            <Mono className="break-all text-xs">{trigger.url}</Mono>
            {trigger.runsAsYou && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={capturing}
                  onClick={() => void toggleCapture()}
                  className={quietButton}
                >
                  <Radio aria-hidden className="size-3.5" />
                  {isListening ? 'Stop listening for test event' : 'Listen for test event (5 min)'}
                </button>
                {isListening && (
                  <span className="text-xs text-sky-600 dark:text-sky-400">
                    Waiting for next signed request (will capture without waking bot)
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        <Problem>{problem}</Problem>

        {!deliveries.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No deliveries recorded yet. Arm test mode or send a signed POST request to inspect a
            payload.
          </p>
        ) : (
          <div className="flex flex-col divide-y divide-border/60 rounded-[10px] border border-border/70">
            {deliveries.map((delivery) => {
              const isOpen = expanded === delivery.id;
              return (
                <div key={delivery.id} className="flex flex-col gap-2 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusBadgeClass(delivery.status)}`}
                      >
                        {delivery.status}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {formatTime(delivery.receivedAt)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {trigger?.runsAsYou && (
                        <button
                          type="button"
                          disabled={busyId === delivery.id}
                          onClick={() => void handleReplay(delivery)}
                          className={quietButton}
                        >
                          <RotateCcw aria-hidden className="size-3" />
                          Replay
                        </button>
                      )}
                      <button
                        type="button"
                        className={quietButton}
                        onClick={() => setExpanded(isOpen ? null : delivery.id)}
                      >
                        {isOpen ? 'Hide' : 'Inspect'}
                      </button>
                    </div>
                  </div>
                  {delivery.matchReason && (
                    <p className="text-xs text-muted-foreground">Note: {delivery.matchReason}</p>
                  )}
                  {delivery.error && <p className="text-xs text-destructive">{delivery.error}</p>}
                  {isOpen && (
                    <div className="flex flex-col gap-2 pt-1">
                      <div className="rounded-[8px] bg-muted/60 p-2">
                        <div className="mb-1 text-xs font-medium text-muted-foreground">
                          Headers
                        </div>
                        <pre className="max-h-32 overflow-auto text-xs">
                          {JSON.stringify(delivery.headers, null, 2)}
                        </pre>
                      </div>
                      <div className="rounded-[8px] bg-muted/60 p-2">
                        <div className="mb-1 text-xs font-medium text-muted-foreground">
                          Payload
                        </div>
                        <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words text-xs">
                          {delivery.payloadJson}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </PanelSheet>
  );
}
