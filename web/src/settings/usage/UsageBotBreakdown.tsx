import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  formatMicros,
  routeName,
  formatDuration,
  formatTokens,
  headline,
  jobLabel,
  runTime,
  shares,
  type Usage,
} from '@/data';
import { keyed } from '@/lib';
import { latestChat } from '@/live';
import { useWorkspace } from '@/workspace-context';
import { Face } from '@/workspace-context';
import { Group } from '@/forms';

function ShareBar({ share }: { share: number }) {
  return (
    <span aria-hidden className="block h-1 w-full overflow-hidden rounded-full bg-foreground/8">
      <span
        className="block h-full rounded-full bg-foreground/45"
        style={{ width: `${Math.max(share > 0 ? 2 : 0, share * 100)}%` }}
      />
    </span>
  );
}

function modelName(
  model: string | null,
  models: readonly { id: string; name: string }[],
): string | null {
  if (!model) return null;
  return models.find((m) => m.id === model)?.name ?? model;
}

const TOP_BOTS = 10;

const TOP_RUNS = 5;

type BotRow = Usage['bots'][number];

type BotLine = { key: string; row: BotRow; removed: number };

function botLines(rows: readonly BotRow[], known: ReadonlySet<string>): BotLine[] {
  const lines = rows
    .filter((row) => known.has(row.botId))
    .map((row) => ({ key: row.botId, row, removed: 0 }));
  const gone = rows.filter((row) => !known.has(row.botId));
  const [first] = gone;
  if (first) {
    const sum = (field: 'amountMicros' | 'tokens' | 'seconds') =>
      gone.reduce((total, row) => total + row[field], 0);
    lines.push({
      key: 'removed',
      row: {
        ...first,
        model: null,
        amountMicros: sum('amountMicros'),
        tokens: sum('tokens'),
        seconds: sum('seconds'),
      },
      removed: gone.length,
    });
  }
  return lines.sort(
    (a, b) =>
      b.row.amountMicros - a.row.amountMicros ||
      b.row.tokens - a.row.tokens ||
      b.row.seconds - a.row.seconds,
  );
}

function ShowAll({ all, total, onToggle }: { all: boolean; total: number; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="flex w-full items-center justify-center px-4 py-2.5 text-sm text-muted-foreground transition-colors duration-[120ms] hover:bg-accent/70 hover:text-foreground focus-visible:-outline-offset-2"
    >
      {all ? 'Show fewer' : `Show all ${total}`}
    </button>
  );
}

export function ByBot({ usage }: { usage: Usage }) {
  const { state } = useWorkspace();
  const navigate = useNavigate();
  const [all, setAll] = useState(false);
  if (!usage.bots.length) return null;
  const known = new Set(state.bots.map((b) => b.id));
  const lines = botLines(usage.bots, known);
  const shareOf = new Map(
    shares(lines.map((line) => line.row)).map(({ row, share }) => [row, share]),
  );
  const shown = all ? lines : lines.slice(0, TOP_BOTS);
  const open = (botId: string) => {
    const chat = latestChat(state, botId);
    void navigate(
      chat
        ? {
            to: '/b/$botId/c/$chatId',
            params: { botId, chatId: chat.id },
            search: { panel: 'details' },
          }
        : { to: '/b/$botId', params: { botId }, search: { panel: 'details' } },
    );
  };
  return (
    <Group title="By bot">
      {shown.map(({ key, row, removed }) => {
        const bot = removed ? undefined : state.bots.find((b) => b.id === row.botId);
        const model = removed ? null : modelName(row.model, state.models);
        const detail = [
          removed ? `${removed} removed ${removed === 1 ? 'bot' : 'bots'}` : null,
          row.seconds > 0 ? formatDuration(row.seconds) : null,
          model,
        ]
          .filter(Boolean)
          .join(' · ');
        const body = (
          <>
            <span className="flex size-8 shrink-0 items-center justify-center">
              {bot ? (
                <Face botId={bot.id} size={32} decorative />
              ) : (
                <span aria-hidden className="size-7 rounded-full bg-foreground/10" />
              )}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex items-baseline justify-between gap-3">
                <span className="truncate text-base">{bot?.name ?? 'Removed bots'}</span>
                <span className="flex shrink-0 gap-3 text-sm">
                  <span className="tabular w-16 text-right">
                    {row.amountMicros > 0 ? formatMicros(row.amountMicros) : '—'}
                  </span>
                  <span className="tabular w-20 text-right text-muted-foreground">
                    {row.tokens > 0 ? `${formatTokens(row.tokens)} tokens` : '—'}
                  </span>
                </span>
              </span>
              <ShareBar share={shareOf.get(row) ?? 0} />
              {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
            </span>
          </>
        );
        return bot ? (
          <button
            key={key}
            type="button"
            onClick={() => open(bot.id)}
            className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors duration-[120ms] hover:bg-accent/70 focus-visible:-outline-offset-2"
          >
            {body}
            <span className="sr-only">Open {bot.name}’s details</span>
          </button>
        ) : (
          <div key={key} className="flex items-center gap-3 px-4 py-2.5">
            {body}
          </div>
        );
      })}
      {lines.length > TOP_BOTS && (
        <ShowAll all={all} total={lines.length} onToggle={() => setAll((value) => !value)} />
      )}
    </Group>
  );
}

export function ByJob({ usage }: { usage: Usage }) {
  if (!usage.jobs.length) return null;
  const unreported = usage.plans
    .filter((p) => p.id !== 'chatgpt')
    .reduce((sum, p) => sum + p.unreported, 0);
  return (
    <Group title="By job">
      {shares(usage.jobs).map(({ row, share }) => {
        const detail = [
          row.amountMicros > 0 && row.tokens > 0 ? `${formatTokens(row.tokens)} tokens` : null,
          row.job === 'computer_time' && row.amountMicros > 0 ? formatDuration(row.seconds) : null,
          row.job === 'coding_agents' && unreported > 0
            ? `${unreported} ${unreported === 1 ? 'session' : 'sessions'} not reported by the agent`
            : null,
          row.job === 'fixed' ? 'Pro-rated per day' : null,
          row.routes?.length ? `via ${row.routes.map(routeName).join(', ')}` : null,
        ]
          .filter(Boolean)
          .join(' · ');
        return (
          <div key={row.job} className="flex flex-col gap-1 px-4 py-2.5">
            <span className="flex items-baseline justify-between gap-3">
              <span className="truncate text-base">{jobLabel(row.job)}</span>
              <span className="tabular shrink-0 text-sm">{headline(row)}</span>
            </span>
            <ShareBar share={share} />
            {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
          </div>
        );
      })}
    </Group>
  );
}

export function TopRuns({ usage }: { usage: Usage }) {
  const { state, openChat } = useWorkspace();
  const [all, setAll] = useState(false);
  if (!usage.topRuns.length) return null;
  return (
    <Group title="Most expensive runs">
      {keyed(
        all ? usage.topRuns : usage.topRuns.slice(0, TOP_RUNS),
        (run) => run.runId ?? `${run.chatId}-${run.at}`,
      ).map(({ key, item: run }) => {
        const bot = run.botId ? state.bots.find((b) => b.id === run.botId) : undefined;
        const chatExists = state.chats.some((c) => c.id === run.chatId);
        const meta = [jobLabel(run.kind), modelName(run.model, state.models)]
          .filter(Boolean)
          .join(' · ');
        const body = (
          <>
            <span className="flex size-6 shrink-0 items-center justify-center">
              {bot ? (
                <Face botId={bot.id} size={22} decorative paused />
              ) : (
                <span aria-hidden className="size-5 rounded-full bg-foreground/10" />
              )}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-baseline justify-between gap-3">
                <span className="truncate text-base">
                  {bot?.name ?? 'Removed bot'}
                  <span className="text-muted-foreground">
                    {' '}
                    · {runTime(run.at, usage.timezone)}
                  </span>
                </span>
                <span className="tabular shrink-0 text-sm">{headline(run)}</span>
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {meta}
                {run.amountMicros > 0 && run.tokens > 0
                  ? ` · ${formatTokens(run.tokens)} tokens`
                  : ''}
              </span>
            </span>
          </>
        );
        return bot && chatExists ? (
          <button
            key={key}
            type="button"
            onClick={() =>
              openChat(bot.id, run.chatId, run.runId ? `cost-${run.runId}` : undefined)
            }
            className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors duration-[120ms] hover:bg-accent/70 focus-visible:-outline-offset-2"
          >
            {body}
          </button>
        ) : (
          <div key={key} className="flex items-center gap-3 px-4 py-2.5">
            {body}
          </div>
        );
      })}
      {usage.topRuns.length > TOP_RUNS && (
        <ShowAll
          all={all}
          total={usage.topRuns.length}
          onToggle={() => setAll((value) => !value)}
        />
      )}
    </Group>
  );
}
