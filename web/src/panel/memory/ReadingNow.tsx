import { useState, type ReactNode } from 'react';
import { BookOpen, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib';
import type { Bot, Compaction, ConversationContext } from '@/data';
import { Section } from '../rows';
import { Disclosure, Group, Mono } from '@/forms';

const entriesWord = (count: number) => `${count} ${count === 1 ? 'message' : 'messages'}`;

function whyLine(record: Compaction): string | null {
  switch (record.audit?.trigger ?? record.reason) {
    case 'budget':
    case 'threshold':
      return 'The conversation was nearly full.';
    case 'overflow':
      return 'The model ran out of room.';
    case 'warm_cache':
      return 'The conversation was getting long and quiet, so it was condensed while that was cheap.';
    case 'manual':
      return 'You asked to condense it.';
    default:
      return null;
  }
}

function summaryText(raw: string | null): string | null {
  const text = (raw ?? '')
    .replace(/^[^<]*<summary>\s*/, '')
    .replace(/\s*<\/summary>\s*$/, '')
    .trim();
  return text || null;
}

const DATE_FIELDS = { weekday: 'short', day: 'numeric', month: 'short' } as const;
const localDate = new Intl.DateTimeFormat(undefined, DATE_FIELDS);

function dateFormatter(zone: string | null): Intl.DateTimeFormat {
  if (!zone) return localDate;
  try {
    return new Intl.DateTimeFormat(undefined, { ...DATE_FIELDS, timeZone: zone });
  } catch {
    return localDate;
  }
}

function dayRange(from: number, to: number, zone: string | null): string {
  const format = dateFormatter(zone);
  const first = format.format(from);
  const last = format.format(to);
  return first === last ? first : `${first} to ${last}`;
}

function coveredLine(record: Compaction, zone: string | null): string {
  const span = record.audit?.coveredAt;
  const count = entriesWord(record.coveredCount);
  return span?.from != null && span.to != null
    ? `${count}, from ${dayRange(span.from, span.to, zone)}.`
    : `${count}.`;
}

function keptLine(record: Compaction): string | null {
  const parts: string[] = [];
  const kept = record.audit?.keptEntries;
  if (kept != null && kept > 0) parts.push(`The latest ${entriesWord(kept)}, word for word.`);
  const open = record.pinned?.openWork ?? 0;
  if (open > 0)
    parts.push(
      `${open} open ${open === 1 ? 'item' : 'items'} carried with ${open === 1 ? 'its' : 'their'} name.`,
    );
  return parts.length ? parts.join(' ') : null;
}

const degraded = (record: Compaction) => record.audit?.quality === 'degraded';

const LOST_DETAIL =
  'The summary did not pass Botroom’s own check, so some detail may be missing from it. Your open work, rules and the exact dates and amounts were taken from Botroom’s records and are still carried.';

function technicalText(
  record: Compaction,
  technical: ConversationContext['technical'] | undefined,
): string {
  const lines = [
    `compaction       ${record.id}`,
    `generation       ${record.generation}`,
    `reason           ${record.reason}`,
    `covered entries  ${record.coveredCount}`,
    `kept from entry  ${record.keptEntryId}`,
  ];
  if (record.audit?.quality)
    lines.push(
      `summary quality  ${record.audit.quality}${record.audit.reason ? `: ${record.audit.reason}` : ''}`,
    );
  if (technical) {
    lines.push(`context window   ${technical.contextWindow.toLocaleString('en')} tokens`);
    if (technical.lastInputTokens != null)
      lines.push(`last input       ${technical.lastInputTokens.toLocaleString('en')} tokens`);
    lines.push(`condense at      ${technical.compactAt.toLocaleString('en')} tokens`);
  }
  return lines.join('\n');
}

function Line({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 px-3.5 py-2.5">
      <span className="text-base">{title}</span>
      {children && <span className="text-sm text-muted-foreground">{children}</span>}
    </div>
  );
}

export function ReadingNow({
  bot,
  record,
  zone,
  technical,
}: {
  bot: Bot;
  record: Compaction | null;
  zone: string | null;
  technical?: ConversationContext['technical'];
}) {
  const [showAll, setShowAll] = useState(false);
  const title = `What ${bot.name} is reading now`;
  if (!record)
    return (
      <p className="flex items-start gap-2 px-1 text-xs leading-relaxed text-muted-foreground">
        <BookOpen aria-hidden className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
        <span>{bot.name} reads this whole conversation. Nothing has been summarised.</span>
      </p>
    );
  const summary = summaryText(record.summary);
  const kept = keptLine(record);
  const why = whyLine(record);
  const long = !!summary && (summary.length > 200 || summary.split('\n').length > 3);
  return (
    <Section title={title}>
      <Group>
        <Line title="Earlier messages">
          {bot.name} reads a summary of them. They stay in the conversation, and {bot.name} can
          search and read them.
        </Line>
        <Line title="Summarised">{coveredLine(record, zone)}</Line>
        {kept && <Line title="Kept word for word">{kept}</Line>}
        {why && <Line title="Why">{why}</Line>}
        {degraded(record) && (
          <Line
            title={
              <span className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                <TriangleAlert aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
                Some detail may be missing
              </span>
            }
          >
            {LOST_DETAIL}
          </Line>
        )}
        {summary && (
          <Line title="Summary">
            <span
              className={cn(
                'block whitespace-pre-wrap break-words',
                long && !showAll && 'line-clamp-3',
              )}
            >
              {summary}
            </span>
            {long && (
              <button
                type="button"
                aria-expanded={showAll}
                onClick={() => setShowAll(!showAll)}
                className="mt-1 block h-7 rounded-md text-sm text-muted-foreground hover:text-foreground"
              >
                {showAll ? 'Show less' : 'Show all'}
              </button>
            )}
          </Line>
        )}
        <div className="px-3.5 py-2">
          <Disclosure>
            <Mono>{technicalText(record, technical)}</Mono>
          </Disclosure>
        </div>
      </Group>
    </Section>
  );
}
