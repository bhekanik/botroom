import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { deleteMeeting, errorMessage, listMeetings, type Bot, type MeetingRecord } from '@/data';
import { ConfirmDialog, Group, InlineError, Row, quietButton } from '@/forms';

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function LogsMeetingsSection({
  botId,
  bots,
  showEmpty,
}: {
  botId: string | null;
  bots: readonly Bot[];
  showEmpty: boolean;
}) {
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<MeetingRecord | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listMeetings(botId ?? undefined);
      setMeetings(Array.isArray(res?.meetings) ? res.meetings : []);
    } catch (err) {
      setError(errorMessage(err, 'Could not load meetings.'));
    } finally {
      setLoading(false);
    }
  }, [botId]);

  useEffect(() => {
    void load();
  }, [load]);

  const botName = (id: string) => bots.find((bot) => bot.id === id)?.name;
  if (!loading && meetings.length === 0 && !showEmpty && !error) return null;

  return (
    <>
      <Group title="Meetings" headingLevel="h2">
        {error ? (
          <Row label="Could not load meetings" help={error}>
            <button type="button" className={quietButton} onClick={() => void load()}>
              Try again
            </button>
          </Row>
        ) : meetings.length > 0 ? (
          meetings.map((item) => {
            const name = !botId ? botName(item.botId) : undefined;
            const status =
              item.status === 'processing'
                ? 'Writing notes…'
                : item.status === 'failed'
                  ? item.error || 'Failed'
                  : item.durationSec > 0
                    ? `Ready · ${formatDuration(item.durationSec)}`
                    : 'Ready';
            return (
              <Row key={item.id} label={item.title} help={name ? `${name} · ${status}` : status}>
                <button
                  type="button"
                  aria-label={`Delete meeting ${item.title}`}
                  className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-destructive"
                  onClick={() => setRemoving(item)}
                >
                  <Trash2 aria-hidden className="size-4" strokeWidth={1.75} />
                </button>
              </Row>
            );
          })
        ) : (
          <Row
            label={loading ? 'Loading meetings…' : 'No meetings captured yet'}
            help={
              loading
                ? undefined
                : 'Use the + menu in any chat to record audio or paste a meeting transcript.'
            }
          />
        )}
      </Group>
      <InlineError message={null} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={`Delete “${removing?.title ?? 'this meeting'}”?`}
        confirmLabel="Delete meeting"
        description="Removes this captured meeting record and its transcript. Replies already posted in chat stay as they are."
        onConfirm={async () => {
          if (!removing) return;
          await deleteMeeting(removing.id);
          setMeetings((prev) => prev.filter((item) => item.id !== removing.id));
        }}
      />
    </>
  );
}
