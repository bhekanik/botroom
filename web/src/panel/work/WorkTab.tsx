import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { age, panelSnapshot, type Bot, type WorkItem } from '@/data';
import { WorkControls } from './WorkControls';
import { observeWorkItems, useConfirmedWork } from './confirmed-work';
import { useWorkspace } from '@/workspace-context';
import { Empty, Section } from '../rows';
import { EndingNote } from '../EndingNote';
import { WatchRow } from './WatchRow';
import { Schedules } from '../details/BotSchedules';
import { ScheduleSheet } from '../details/ScheduleSheet';
import { BotWebhooks } from '../details/BotWebhooks';
import { WaitingSections } from '../requests/WaitingSections';
import { botWaitingSections } from '../requests/waiting-rows';
import { Group, Row } from '@/forms';
import { dollars, goalDay } from '@/decision-cards';

type Goal = NonNullable<WorkItem['goal']>;

const STATUS_WORDS: Record<string, string> = {
  open: 'Open',
  working: 'Working',
  pausing: 'Pausing',
  paused: 'Paused',
  done: 'Done',
  closed: 'Closed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

const AUTHORITY_WORDS: Record<string, string> = {
  read: 'Read only',
  write: 'Can make approved changes',
  none: 'No special access',
};

function goalStatus(item: WorkItem): string {
  if (item.status === 'pausing') return 'Pausing';
  if (item.status === 'paused') return 'Paused';
  if (!item.goal || item.goal.state === 'ended')
    return STATUS_WORDS[item.status] ?? item.status.replaceAll('_', ' ');
  return item.goal.state === 'limit' ? 'Stopped at its limit' : 'Working on its own';
}

function goalCan(goal: Goal): string | null {
  const sends = goal.lines
    .filter((line) => line.sink === 'net.send')
    .flatMap((line) => line.recipients ?? line.hosts ?? []);
  const reads = goal.lines
    .filter((line) => line.sink === 'net.read')
    .flatMap((line) => line.hosts ?? []);
  const parts = [
    sends.length ? `email ${sends.join(', ')}` : '',
    reads.length ? `read ${reads.join(', ')}` : '',
  ].filter(Boolean);
  return parts.length ? `Can ${parts.join(', and ')}` : null;
}

function GoalLines({ goal, zone }: { goal: Goal; zone?: string | null }) {
  const can = goalCan(goal);
  return (
    <>
      <span className="tabular">
        Until {goalDay(goal.endsAt ?? Date.now(), zone)} · {dollars(goal.spentMicros ?? 0)} of{' '}
        {dollars(goal.spendLimitMicros ?? 0)} spent
      </span>
      {can && <span>{can}</span>}
    </>
  );
}

function compactSummary(text: string | null | undefined, max = 96): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max - 1);
  const boundary = slice.lastIndexOf(' ');
  const trimmed = (boundary > Math.floor(max / 2) ? slice.slice(0, boundary) : slice)
    .replace(/[,:;.\-\u2014]+$/, '')
    .trimEnd();
  return `${trimmed}…`;
}

function workRowLead(item: WorkItem): string {
  if (item.waitingOn) return `Waiting on: ${compactSummary(item.waitingOn)}`;
  if (item.nextActionAt) return `Next check: ${new Date(item.nextActionAt).toLocaleString()}`;
  if (item.watch) return `Watching ${watchHost(item.watch.url)}`;
  if (item.doneWhen) return compactSummary(item.doneWhen);
  return `Updated ${age(item.updated)}`;
}

function statusPillClass(status: string): string {
  if (status === 'blocked')
    return 'shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-400';
  return 'shrink-0 rounded-full bg-background px-2 py-0.5 text-xs text-muted-foreground';
}

function watchHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function WorkTab({ bot }: { bot: Bot }) {
  const { state, chatId, loadingChat, openChat } = useWorkspace();
  const [newSchedule, setNewSchedule] = useState(false);
  const confirmed = useConfirmedWork();
  const snapshot = panelSnapshot(state);
  const items = snapshot.work;
  useEffect(() => {
    if (!loadingChat && chatId && items.length) observeWorkItems(items);
  }, [loadingChat, chatId, items]);
  if (loadingChat)
    return (
      <p role="status" className="px-1 text-sm text-muted-foreground">
        Loading work…
      </p>
    );
  if (!chatId) return <Empty>Talk to {bot.name} first to see its open work.</Empty>;
  const watches = snapshot.schedules.filter(
    (schedule) => schedule.chatId === chatId && schedule.spec.type === 'arrival_watch',
  );
  const waiting = botWaitingSections(state, bot.id);
  const goalCardFor = (workItemId: string) =>
    state.policyCards.find(
      (card) =>
        card.chatId === chatId &&
        card.payload.kind === 'task' &&
        (card.payload as { goal?: { workItemId?: string } }).goal?.workItemId === workItemId,
    );
  return (
    <div className="flex flex-col gap-4">
      {waiting.length > 0 && <WaitingSections sections={waiting} />}
      <Section title={items.length > 0 ? `Open work (${items.length})` : 'Open work'}>
        {items.length > 0 && (
          <p className="px-1 text-xs text-muted-foreground">
            What {bot.name} is tracking in the background. Pausing stops automatic checks until you
            resume.
          </p>
        )}
        {items.length ? (
          <Group>
            {items.map((current) => {
              const receipt = confirmed.get(current.id);
              const receiptRev = receipt?.revision ?? 0;
              const currentRev = current.revision ?? 0;
              const item =
                receipt && receiptRev > currentRev
                  ? {
                      ...current,
                      status: receipt.status,
                      revision: receipt.revision,
                      pauseProblem: receipt.pauseProblem,
                      updated: receipt.updated,
                    }
                  : receipt &&
                      receiptRev === currentRev &&
                      receipt.pauseProblem &&
                      !current.pauseProblem
                    ? { ...current, pauseProblem: receipt.pauseProblem }
                    : current;
              const hasDetails = Boolean(
                item.doneWhen ||
                item.nextAction ||
                item.waitingOn ||
                item.nextActionAt ||
                item.watch ||
                item.evidence ||
                item.authority,
              );
              return (
                <Row
                  key={item.id}
                  label={item.title}
                  help={workRowLead(item)}
                  below={
                    <>
                      {item.ending && <EndingNote ending={item.ending} />}
                      {item.goal && item.goal.state !== 'ended' && (
                        <div className="flex flex-col gap-1 pt-1 text-sm text-muted-foreground">
                          <GoalLines goal={item.goal} zone={state.settings.timezone} />
                          {(() => {
                            const card = goalCardFor(item.id);
                            return card ? (
                              <span>
                                <button
                                  type="button"
                                  onClick={() => openChat(bot.id, chatId, `policy-${card.id}`)}
                                  className="text-sm font-medium text-foreground underline underline-offset-2 hover:text-foreground/80"
                                >
                                  {item.goal.state === 'limit'
                                    ? 'Open in chat to allow more or stop'
                                    : 'Open goal in chat'}
                                </button>
                              </span>
                            ) : null;
                          })()}
                        </div>
                      )}
                      {hasDetails && (
                        <details className="group pt-1">
                          <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                            <ChevronRight
                              aria-hidden
                              className="size-3.5 shrink-0 transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none"
                              strokeWidth={1.75}
                            />
                            Details
                          </summary>
                          <div className="flex flex-col gap-1 pt-1.5 text-sm text-muted-foreground">
                            {item.doneWhen && <span>Done when: {item.doneWhen}</span>}
                            {item.nextAction && <span>Next: {item.nextAction}</span>}
                            {item.waitingOn && <span>Waiting on: {item.waitingOn}</span>}
                            {item.nextActionAt ? (
                              <span>Wake: {new Date(item.nextActionAt).toLocaleString()}</span>
                            ) : null}
                            {item.watch ? (
                              <span>
                                Watching: {watchHost(item.watch.url)} · every{' '}
                                {item.watch.everyMinutes} min
                                {item.watch.lastChanged
                                  ? ` · changed ${age(item.watch.lastChanged)}`
                                  : ' · no change yet'}
                                {item.watch.failures
                                  ? ` · ${item.watch.failures} failed check${item.watch.failures === 1 ? '' : 's'}`
                                  : ''}
                              </span>
                            ) : null}
                            <span>
                              {AUTHORITY_WORDS[item.authority] ??
                                item.authority.replaceAll('_', ' ')}{' '}
                              · updated {age(item.updated)}
                            </span>
                            {item.evidence && <span>Evidence: {item.evidence}</span>}
                          </div>
                        </details>
                      )}
                      {item.canControl === true &&
                        item.closed == null &&
                        item.goal?.state !== 'ended' && <WorkControls item={item} />}
                    </>
                  }
                >
                  <span className={statusPillClass(item.status)}>{goalStatus(item)}</span>
                </Row>
              );
            })}
          </Group>
        ) : (
          <p className="px-1 text-xs text-muted-foreground">
            No open work. {bot.name} adds an item here when it owns a multi-step task.
          </p>
        )}
      </Section>
      {watches.length > 0 && (
        <Section title={`Watches (${watches.length})`}>
          <Group>
            {watches.map((schedule) => (
              <WatchRow key={schedule.id} schedule={schedule} />
            ))}
          </Group>
        </Section>
      )}
      <Schedules bot={bot} onNew={() => setNewSchedule(true)} />
      <BotWebhooks bot={bot} />
      <p className="px-1 text-xs text-muted-foreground">
        This is the bot’s own ledger, not a permission. Your decision rights and approvals still
        apply.
      </p>
      <ScheduleSheet bot={bot} open={newSchedule} onOpenChange={setNewSchedule} />
    </div>
  );
}
