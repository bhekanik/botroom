import { useEffect, useMemo, useState } from 'react';
import { ApiError, errorMessage, readDoctorCase, dateInfo } from '@/data';
import {
  FILTERS,
  statusLabel,
  ago,
  botLead,
  caseLine,
  clock,
  closedByLaterHandoff,
  eventText,
  type DoctorCase,
  type DoctorPage as Page,
  type FilterId,
} from './doctor';
import { Link } from '@tanstack/react-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Stethoscope } from 'lucide-react';
import { cn } from '@/lib';
import { useWorkspace } from '@/workspace-context';
import { BotFace, FaceSchema, seededFace, type FaceSpec } from '@/faces';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { doctorListQuery } from './doctor-query';
import { markDoctorSeen } from './seen';
import { Header } from './DoctorHeader';

const useNow = (every = 30_000) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
};

export function DoctorPage() {
  const { state, narrow } = useWorkspace();
  const client = useQueryClient();
  const zone = state.settings.timezone;
  const now = useNow();
  const [filter, setFilter] = useState<FilterId>('all');
  const [opened, setOpened] = useState<string | null>(null);
  const query = useInfiniteQuery(doctorListQuery(filter));
  const first = query.data?.pages[0] ?? null;
  const cases = useMemo(() => query.data?.pages.flatMap((page) => page.cases) ?? [], [query.data]);
  const gaveUpAt = state.doctorSettings?.lastGaveUpAt ?? null;
  useEffect(() => {
    markDoctorSeen(gaveUpAt);
  }, [gaveUpAt]);

  return (
    <section aria-labelledby="doctor-heading" className="flex h-full min-h-0 flex-col">
      <Header
        page={first}
        narrow={narrow}
        zone={zone}
        now={now}
        onChanged={() => client.invalidateQueries({ queryKey: ['doctor'] })}
      />
      <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 pb-10 pt-2 sm:px-6">
          {query.error && !first ? (
            <LoadProblem error={query.error} retry={() => void query.refetch()} />
          ) : !first ? (
            <Loading />
          ) : (
            <>
              <Summary summary={first.summary} />
              <CaseFilters filter={filter} onFilter={setFilter} />
              {cases.length === 0 ? (
                <Empty filtered={filter !== 'all'} />
              ) : (
                <ul className="flex flex-col" aria-label="Cases">
                  {cases.map((item) => (
                    <CaseRow
                      key={item.id}
                      item={item}
                      zone={zone}
                      now={now}
                      onOpen={() => setOpened(item.id)}
                    />
                  ))}
                </ul>
              )}
              {query.hasNextPage && (
                <CasePagination
                  failed={query.isFetchNextPageError}
                  loading={query.isFetchingNextPage}
                  onMore={() => void query.fetchNextPage()}
                />
              )}
              <Audit page={first} now={now} />
            </>
          )}
        </div>
      </div>
      <CaseSheet id={opened} onClose={() => setOpened(null)} zone={zone} narrow={narrow} />
    </section>
  );
}

function CaseFilters({
  filter,
  onFilter,
}: {
  filter: FilterId;
  onFilter: (filter: FilterId) => void;
}) {
  return (
    <div role="group" aria-label="Filter cases" className="flex flex-wrap gap-1.5">
      {FILTERS.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={filter === item.id}
          onClick={() => onFilter(item.id)}
          className={cn(
            'h-8 rounded-full border px-3 text-sm transition-colors duration-[120ms]',
            filter === item.id
              ? 'border-transparent bg-accent text-foreground'
              : 'border-border text-muted-foreground hover:bg-accent/60 hover:text-foreground',
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function CasePagination({
  failed,
  loading,
  onMore,
}: {
  failed: boolean;
  loading: boolean;
  onMore: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-2">
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          Couldn’t load more cases.
        </p>
      )}
      <button
        type="button"
        disabled={loading}
        onClick={onMore}
        className="h-9 rounded-[10px] border border-border px-4 text-sm text-foreground transition-colors duration-[120ms] hover:bg-accent disabled:opacity-50"
      >
        {loading ? 'Loading…' : failed ? 'Try again' : 'Show more'}
      </button>
    </div>
  );
}

function Summary({ summary }: { summary: Page['summary'] }) {
  const items = [
    ['Healed', summary.healed],
    ['Waiting', summary.waiting],
    ['Gave up', summary.gave_up],
    ['Not retried', summary.not_retried],
  ] as const;
  return (
    <div>
      <h2 className="pb-1.5 text-sm font-medium text-muted-foreground">Last {summary.days} days</h2>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {items.map(([label, value]) => (
          <div key={label} className="rounded-[12px] border border-border px-3 py-2.5">
            <dd className="tabular text-xl font-semibold">{value}</dd>
            <dt className="text-sm text-muted-foreground">{label}</dt>
          </div>
        ))}
      </dl>
    </div>
  );
}

function CaseFace({ item, size }: { item: DoctorCase; size: number }) {
  const parsed = FaceSchema.safeParse(item.bot?.face);
  const face: FaceSpec = parsed.success ? parsed.data : seededFace(item.bot?.id ?? item.id);
  return (
    <BotFace face={face} state="idle" size={size} paused label={`${item.bot?.name ?? 'A bot'}`} />
  );
}

function CaseRow({
  item,
  zone,
  now,
  onOpen,
}: {
  item: DoctorCase;
  zone: string | null;
  now: number;
  onOpen: () => void;
}) {
  const title = item.chat?.title ?? 'Private chat';
  const detail =
    item.status === 'waiting' && item.nextAt
      ? `Next try ${clock(item.nextAt, zone, now)}`
      : closedByLaterHandoff(item) || (item.status === 'superseded' && item.judgement)
        ? null
        : `${item.attempts} of ${item.maxAttempts} tries`;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        data-case-row={item.status}
        className="flex min-h-[56px] w-full items-center gap-3 rounded-[10px] px-2 py-2 text-left transition-colors duration-[120ms] hover:bg-accent/60"
      >
        <CaseFace item={item} size={32} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-base">{title}</span>
          <span className="truncate text-sm text-muted-foreground">{caseLine(item)}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end text-sm">
          <span className={cn(item.status === 'gave_up' ? 'text-destructive' : 'text-foreground')}>
            {closedByLaterHandoff(item) ? 'Closed' : statusLabel(item.status)}
          </span>
          <span className="text-muted-foreground">
            {detail ? `${detail} · ` : ''}
            {ago(item.updated, now)}
          </span>
        </span>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
      </button>
    </li>
  );
}

function CaseSheet({
  id,
  onClose,
  zone,
  narrow,
}: {
  id: string | null;
  onClose: () => void;
  zone: string | null;
  narrow: boolean;
}) {
  const detail = useQuery({
    queryKey: ['doctor', 'case', id],
    enabled: id !== null,
    retry: false,
    queryFn: ({ signal }) => readDoctorCase(id ?? '', signal),
  });
  const item = detail.data?.case ?? null;
  return (
    <Sheet
      open={id !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        side={narrow ? 'bottom' : 'right'}
        className={cn('gap-0', narrow ? 'max-h-[85dvh]' : 'w-full sm:max-w-md')}
      >
        <SheetHeader className="border-b border-border">
          <SheetTitle>{item ? (item.chat?.title ?? 'Private chat') : 'Case'}</SheetTitle>
          <SheetDescription>
            {item
              ? `${botLead(item)}${item.failure} · ${closedByLaterHandoff(item) ? 'Closed' : statusLabel(item.status)}`
              : detail.error
                ? 'The timeline didn’t load'
                : 'Loading the timeline'}
          </SheetDescription>
        </SheetHeader>
        <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {detail.error ? (
            <div className="flex flex-col items-start gap-3">
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(detail.error)}
              </p>
              <button
                type="button"
                onClick={() => void detail.refetch()}
                className="h-8 rounded-md border px-3 text-sm transition-colors duration-[120ms] hover:bg-accent"
              >
                Try again
              </button>
            </div>
          ) : !detail.data ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <ol aria-label="Timeline" className="flex flex-col gap-3">
              {detail.data.events.map((event) => (
                <li key={event.id} className="flex gap-3 text-sm">
                  <time
                    dateTime={new Date(event.at).toISOString()}
                    className="tabular w-20 shrink-0 text-muted-foreground"
                  >
                    {dateInfo(event.at, zone)?.time}
                  </time>
                  <span className="min-w-0 flex-1">
                    {eventText(event, zone, item?.maxAttempts ?? 3)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
        {item?.chat && (
          <div className="border-t border-border px-4 py-3">
            <Link
              to="/b/$botId/c/$chatId"
              params={{ botId: item.chat.botId, chatId: item.chat.id }}
              onClick={onClose}
              className="inline-flex h-9 items-center gap-1 rounded-[10px] border border-border px-3 text-sm font-medium transition-colors duration-[120ms] hover:bg-accent"
            >
              Open chat
              <ChevronRight aria-hidden className="size-4" strokeWidth={1.75} />
            </Link>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Audit({ page, now }: { page: Page; now: number }) {
  const days = page.retention?.closedCaseDays;
  if (!page.audit.length && !days) return null;
  return (
    <section aria-labelledby="doctor-audit">
      <h2 id="doctor-audit" className="pb-1.5 text-sm font-medium text-muted-foreground">
        Changes
      </h2>
      <ul className="flex flex-col">
        {page.audit.map((row) => (
          <li
            key={row.id}
            className="flex items-baseline justify-between gap-3 px-1 py-1.5 text-sm"
          >
            <span>
              {row.type === 'switch'
                ? `You turned the doctor ${row.enabled ? 'on' : 'off'}`
                : 'You chose not to retry one reply'}
            </span>
            <span className="shrink-0 text-muted-foreground">{ago(row.at, now)}</span>
          </li>
        ))}
      </ul>
      {days ? (
        <p className="px-1 pt-1.5 text-sm text-muted-foreground">
          Keeps {days} days of closed cases
        </p>
      ) : null}
    </section>
  );
}

function Empty({ filtered }: { filtered: boolean }) {
  return (
    <div className="flex flex-col items-center gap-1 py-14 text-center">
      <Stethoscope aria-hidden className="size-6 text-muted-foreground" strokeWidth={1.5} />
      <p className="pt-2 text-base font-medium">
        {filtered ? 'Nothing here' : 'No failed replies to heal yet'}
      </p>
      <p className="max-w-xs text-sm text-muted-foreground">
        {filtered
          ? 'No case has this status in the last 7 days.'
          : 'When a reply fails for a reason that clears up, Botroom retries it and it shows up here.'}
      </p>
    </div>
  );
}

function Loading() {
  return (
    <div aria-busy="true" className="flex flex-col gap-3 pt-2">
      <span className="sr-only">Loading the doctor</span>
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-14 w-full" />
      <Skeleton className="h-14 w-full" />
    </div>
  );
}

function LoadProblem({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 py-14 text-center">
      <p className="text-base font-medium">
        {error instanceof ApiError && error.network
          ? 'Can’t reach Botroom'
          : 'The doctor didn’t load'}
      </p>
      <p className="max-w-xs text-sm text-muted-foreground">{errorMessage(error)}</p>
      <button
        type="button"
        onClick={retry}
        className="h-8 rounded-md border px-3 text-sm transition-colors duration-[120ms] hover:bg-accent"
      >
        Try again
      </button>
    </div>
  );
}
