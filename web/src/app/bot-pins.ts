import {
  useMutation,
  useMutationState,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { z } from '@/lib/zod-config';
import { ApiError, newRequestId, type Bot, type WorkspaceState } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { setBotPin } from './bot-roster-api';

const PinChange = z.object({
  botId: z.string(),
  pinned: z.boolean(),
  operationId: z.string(),
  expectedRevision: z.number().nullable(),
});
const PinRevision = z.object({ revision: z.number() });
type PinChange = z.infer<typeof PinChange>;
type PinAttempt = {
  change: PinChange;
  status: 'idle' | 'pending' | 'success' | 'error';
  savedRevision: number | null;
  error: Error | null;
};

const pinKey = (context: string) => ['bot-pin', context] as const;

function usePinAttempts(context: string): Map<string, PinAttempt> {
  const attempts = useMutationState({
    filters: { mutationKey: pinKey(context) },
    select: (mutation): PinAttempt | null => {
      const change = PinChange.safeParse(mutation.state.variables);
      if (!change.success) return null;
      const saved = PinRevision.safeParse(mutation.state.data);
      return {
        change: change.data,
        status: mutation.state.status,
        savedRevision: saved.data?.revision ?? null,
        error: mutation.state.error,
      };
    },
  });
  return new Map(attempts.flatMap((attempt) => (attempt ? [[attempt.change.botId, attempt]] : [])));
}

const waits = (bot: Bot) =>
  bot.roster?.signal === 'approval' || bot.roster?.signal === 'input' ? 1 : 0;

function comparePlaces(a: Bot, b: Bot): number {
  const left = a.roster,
    right = b.roster;
  if (left?.pinned || right?.pinned) {
    if (!left?.pinned) return 1;
    if (!right?.pinned) return -1;
    return (left.pinOrder ?? 0) - (right.pinOrder ?? 0);
  }
  return (
    waits(b) - waits(a) ||
    (right?.lastMessageAt ?? -1) - (left?.lastMessageAt ?? -1) ||
    a.created.localeCompare(b.created) ||
    a.id.localeCompare(b.id)
  );
}

function place(bots: Bot[], moved: Bot): Bot[] {
  const others = bots.filter((bot) => bot.id !== moved.id);
  const at = others.findIndex((bot) => comparePlaces(moved, bot) < 0);
  others.splice(at < 0 ? others.length : at, 0, moved);
  return others;
}

function withAttempt(bots: Bot[], { change, status, savedRevision }: PinAttempt): Bot[] {
  const bot = bots.find((candidate) => candidate.id === change.botId);
  const roster = bot?.roster;
  if (!bot || !roster) return bots;
  const unseen = status === 'success' && roster.revision < (savedRevision ?? 0);
  if (status !== 'pending' && !unseen) return bots;
  const moved = roster.pinned !== change.pinned;
  const shown = {
    ...bot,
    roster: {
      ...roster,
      pinned: change.pinned,
      pinOrder: moved ? pinOrderAfterMove(bots, change.pinned) : roster.pinOrder,
      revision: savedRevision ?? roster.revision,
    },
  };
  return moved ? place(bots, shown) : bots.map((other) => (other.id === shown.id ? shown : other));
}

function pinOrderAfterMove(bots: Bot[], pinned: boolean): number | null {
  if (!pinned) return null;
  return Math.max(0, ...bots.map((bot) => bot.roster?.pinOrder ?? 0)) + 1;
}

export function usePinnedRoster(incoming: Bot[], context: string): Bot[] {
  return [...usePinAttempts(context).values()].reduce(withAttempt, incoming);
}

function freshestRevision(client: QueryClient, context: string, botId: string): number | null {
  const revisions = client
    .getQueriesData<WorkspaceState>({ queryKey: ['state'] })
    .filter(([, state]) => state?.attention?.context === context)
    .flatMap(([, state]) => state?.bots.find((bot) => bot.id === botId)?.roster?.revision ?? []);
  return revisions.length ? Math.max(...revisions) : null;
}

const outcomeUnknown = (error: Error | null) =>
  !(error instanceof ApiError) || error.network || (error.status ?? 0) >= 500;

export function useBotPin(bot: Bot) {
  const { state, refresh } = useWorkspace();
  const client = useQueryClient();
  const context = state.attention?.context ?? '';
  const attempt = usePinAttempts(context).get(bot.id);
  const mutation = useMutation({
    mutationKey: pinKey(context),
    networkMode: 'always',
    mutationFn: async (change: PinChange) => {
      let expected = change.expectedRevision;
      if (expected === null) {
        await refresh();
        expected = freshestRevision(client, context, change.botId) ?? bot.roster?.revision ?? 0;
        change.expectedRevision = expected;
      }
      return setBotPin(change.botId, change.pinned, expected, change.operationId);
    },
    onSettled: () => void refresh(),
  });
  const start = (pinned: boolean, expectedRevision: number | null) =>
    mutation.mutate({ botId: bot.id, pinned, expectedRevision, operationId: newRequestId() });
  const failed =
    attempt?.status === 'error' && !!bot.roster && bot.roster.pinned !== attempt.change.pinned
      ? attempt
      : null;
  return {
    pending: attempt?.status === 'pending',
    failure: failed && { pinned: failed.change.pinned, error: failed.error },
    set: (pinned: boolean) => {
      if (bot.roster) start(pinned, bot.roster.revision);
    },
    retry: () => {
      if (!failed) return;
      if (outcomeUnknown(failed.error) && failed.change.expectedRevision !== null)
        mutation.mutate({ ...failed.change });
      else start(failed.change.pinned, null);
    },
  };
}
