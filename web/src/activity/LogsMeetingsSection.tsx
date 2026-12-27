import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/workspace-context';
import { Trash2 } from 'lucide-react';
import { deleteMeeting, errorMessage, listMeetings, type Bot, type MeetingRecord } from '@/data';
import { ConfirmDialog, Group, Row } from '@/forms';
import { Button } from '@/components/ui/button';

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
  const [removing, setRemoving] = useState<MeetingRecord | null>(null);
  const client = useQueryClient();
  const context = useWorkspace().state.attention?.context;
  const key = ['log-meetings', context, botId];
  const {
    data: meetings = [],
    isPending: loading,
    error,
    refetch,
  } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const res = await listMeetings(botId ?? undefined);
      if (!Array.isArray(res?.meetings)) throw new Error('Could not load meetings.');
      return res.meetings;
    },
    retry: false,
    refetchOnMount: 'always',
  });

  const botName = (id: string) => bots.find((bot) => bot.id === id)?.name;
  if (!loading && meetings.length === 0 && !showEmpty && !error) return null;

  return (
    <>
      <Group title="Meetings" headingLevel="h2">
        {error && (
          <Row label="Could not load meetings" help={errorMessage(error)}>
            <Button variant="outline" onClick={() => void refetch()}>
              Try again
            </Button>
          </Row>
        )}
        {meetings.length > 0
          ? meetings.map((item) => {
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
                  <Button
                    aria-label={`Delete meeting ${item.title}`}
                    variant="ghost"
                    size="icon"
                    className="hover:text-destructive"
                    onClick={() => setRemoving(item)}
                  >
                    <Trash2 aria-hidden className="size-4" strokeWidth={1.75} />
                  </Button>
                </Row>
              );
            })
          : !error && (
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
          client.setQueriesData<MeetingRecord[]>({ queryKey: ['log-meetings', context] }, (prev) =>
            prev?.filter((item) => item.id !== removing.id),
          );
        }}
      />
    </>
  );
}
