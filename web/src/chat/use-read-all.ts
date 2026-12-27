import { useCallback } from 'react';
import { useToast } from '@/components';
import { leaveReceipt, readThrough } from '@/data';
import type { WorkspaceValue } from '@/workspace-context';

const RECEIPT_BATCH = 100;

type Input = Pick<WorkspaceValue, 'state' | 'chatId' | 'refresh'> & { context: string };

export function useReadAll({ state, chatId, context, refresh }: Input) {
  const toast = useToast();
  const unread = state.attention?.unread;
  return useCallback(() => {
    if (!chatId || !context || !unread?.length) return;
    const through = Math.max(...unread.map((event) => event.id));
    const failures = unread.filter((event) => event.kind === 'failure').map((event) => event.id);
    const run = async () => {
      try {
        await readThrough({ through, context, chatId });
        await Promise.all(
          Array.from({ length: Math.ceil(failures.length / RECEIPT_BATCH) }, (_, batch) =>
            leaveReceipt({
              chatId,
              context,
              eventIds: failures.slice(batch * RECEIPT_BATCH, (batch + 1) * RECEIPT_BATCH) as [
                number,
                ...number[],
              ],
            }),
          ),
        );
      } catch {
        toast.show('Couldn’t mark them as read.', {
          label: 'Try again',
          run: () => void run(),
        });
      } finally {
        await refresh().catch(() => {});
      }
    };
    void run();
  }, [chatId, context, unread, refresh, toast]);
}
