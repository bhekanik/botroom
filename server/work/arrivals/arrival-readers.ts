import type { AppConnections, Mail } from '../../connectors/index.ts';
import { ARRIVAL_INTERVAL } from './arrival-source.ts';
import { todoObservation, todoReady } from './todo-reader.ts';
import type { TodoExecution } from './todo-reader.ts';
import type { Observation } from './watch-sources.ts';

export type ArrivalTarget = {
  watchId: string;
  account: string;
  botId: string;
  chatId: string;
  tool: string;
  args: Record<string, unknown>;
};
export type ArrivalRun = {
  active: () => boolean;
  signal?: AbortSignal;
  authorize: (connectionId: string, dispatch?: boolean) => void;
};
export type ArrivalReader = {
  bind(account: string, args: Record<string, unknown>, target: ReaderScope): string;
  floor?(account: string, args: Record<string, unknown>, target: ReaderScope): number;
  read(target: ArrivalTarget, run: ArrivalRun): Promise<Observation>;
};
export type ReaderScope = { chatId: string; botId: string };
export type ArrivalReaders = Readonly<Record<string, ArrivalReader>>;
type ReaderDeps = {
  mail: Pick<Mail, 'arrivalBinding' | 'arrivalIds'>;
  appConnections: Pick<AppConnections, 'readyForRead' | 'read'>;
  execution: TodoExecution;
  clock: () => number;
};

const WINDOW_MS = 30 * 86400_000;
const CALENDAR_APP = 'google_calendar_events';

function findEvents(value: unknown, depth = 4): Record<string, unknown>[] | null {
  if (!value || typeof value !== 'object' || depth < 0) return null;
  for (const key of ['items', 'events']) {
    const found = (value as Record<string, unknown>)[key];
    if (Array.isArray(found)) return found as Record<string, unknown>[];
  }
  for (const inner of Object.values(value)) {
    const found = findEvents(inner, depth - 1);
    if (found) return found;
  }
  return null;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function calendarObservation(data: unknown): Observation {
  const events = findEvents(data);
  if (!events) throw new Error('The calendar answered in a shape Botroom could not read.');
  const ids: string[] = [];
  const times: number[] = [];
  for (const event of events) {
    const id = text(event?.id);
    if (!id) continue;
    const start = event.start as Record<string, unknown> | undefined;
    ids.push([id, text(event.updated), text(start?.dateTime) || text(start?.date)].join('|'));
    const updated = Date.parse(text(event.updated));
    if (Number.isFinite(updated)) times.push(updated);
  }
  return { ids, newestAt: times.length ? Math.max(...times) : null };
}

export function createArrivalReaders({
  mail,
  appConnections,
  execution,
  clock,
}: ReaderDeps): ArrivalReaders {
  const mailScope = (scope: ReaderScope) => ({
    ...scope,
    botIds: [scope.botId],
    taskId: 'arrival-watch',
    active: () => true,
  });
  const mailContext = (target: ArrivalTarget, run: ArrivalRun) => ({
    chatId: target.chatId,
    botIds: [target.botId],
    taskId: `arrival-watch-${target.watchId}-${clock()}`,
    active: run.active,
    signal: run.signal,
    authorizeCurrent: (connectionId: string) => run.authorize(connectionId, true),
  });
  return Object.freeze({
    mail_search: {
      bind: (account, args, scope) =>
        mail.arrivalBinding(account, String(args.accountId), mailScope(scope)).email,
      floor: (account, args, scope) =>
        mail.arrivalBinding(account, String(args.accountId), mailScope(scope)).route === 'indexed'
          ? ARRIVAL_INTERVAL.localMin
          : ARRIVAL_INTERVAL.min,
      read: (target, run) =>
        mail.arrivalIds(
          target.account,
          String(target.args.accountId),
          target.args.query,
          mailContext(target, run),
        ),
    },
    ms_todo: {
      bind: (account, args) => {
        if (!todoReady(execution, account))
          throw new Error(
            'Pair a computer with Microsoft To Do signed in, and keep it online, before watching To Do.',
          );
        return typeof args.list === 'string' ? args.list : 'your Microsoft To Do';
      },
      read: async (target, run) => {
        run.authorize('todo', false);
        if (!todoReady(execution, target.account))
          throw new Error('No online computer has Microsoft To Do.');
        const seen = await todoObservation(execution, target, run, clock());
        if (!run.active()) throw new Error('The watch is no longer active.');
        return seen;
      },
    },
    calendar_read: {
      bind: (account, args) => {
        if (!appConnections.readyForRead(account, CALENDAR_APP, args.account))
          throw new Error('Connect Google Calendar in Settings before watching it.');
        return typeof args.account === 'string' ? args.account : 'your Google Calendar';
      },
      read: async (target, run) => {
        run.authorize('calendar', false);
        const at = clock();
        const result = await appConnections.read(
          target.account,
          CALENDAR_APP,
          {
            from: new Date(at).toISOString(),
            to: new Date(at + WINDOW_MS).toISOString(),
            ...(target.args.account ? { account: target.args.account } : {}),
            ...(target.args.query ? { query: target.args.query } : {}),
          },
          { botIds: [target.botId], chatId: target.chatId, active: run.active, signal: run.signal },
        );
        if (
          !result ||
          result.status !== 'ok' ||
          !('data' in result) ||
          typeof result.data === 'string'
        )
          throw new Error(
            (result && 'message' in result && String(result.message)) ||
              'The calendar did not return a complete answer.',
          );
        return calendarObservation(result.data);
      },
    },
  });
}
