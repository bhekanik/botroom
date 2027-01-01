import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { AlertCircle, ChevronRight } from 'lucide-react';
import { useWorkspace } from '@/workspace-context';
import { DismissReminder } from '@/decision-cards';
import { age, dateInfo } from '@/data';
import { sectionCount, type WaitingRow, type WaitingSection } from './waiting-rows';
import { Badge } from '@/components/ui/badge';

export function WaitingSections({
  sections,
  rowAction,
}: {
  sections: WaitingSection[];
  rowAction?: (row: WaitingRow) => ReactNode;
}) {
  return (
    <>
      {sections.map((section) => (
        <section
          key={section.id}
          aria-labelledby={`waiting-${section.id}`}
          className="flex flex-col gap-1.5"
        >
          <h2 className="flex items-center gap-1.5 px-1 text-xs font-medium tracking-[0.02em] text-amber-800 dark:text-amber-400">
            <span id={`waiting-${section.id}`}>{section.heading}</span>
            <Badge
              variant="secondary"
              className="min-w-4 bg-amber-500/20 text-[10px] font-semibold tabular"
            >
              {sectionCount(section)}
            </Badge>
          </h2>
          <ul className="flex flex-col gap-1.5">
            {section.rows.map((row) => (
              <Row key={row.key} row={row} action={rowAction?.(row)} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function Row({ row, action }: { row: WaitingRow; action?: ReactNode }) {
  const { panelSheet, bot } = useWorkspace();
  const when = age(row.at);
  const subtitle = bot?.id === row.botId ? 'Needs your decision' : row.botName;
  const className =
    'group flex min-h-12 items-center gap-2.5 rounded-[14px] border border-amber-500/30 bg-amber-500/[0.07] px-3 py-2 outline-none transition-colors duration-[120ms] ease-[var(--ease-quiet)] hover:bg-amber-500/[0.12] focus-visible:ring-2 focus-visible:ring-ring/60';
  const body = (
    <>
      <AlertCircle
        aria-hidden
        className="size-4 shrink-0 text-amber-700 dark:text-amber-400"
        strokeWidth={1.75}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-foreground">{row.title}</span>
        <span className="truncate text-xs text-muted-foreground">{subtitle}</span>
      </span>
      {when && (
        <time
          dateTime={dateInfo(row.at, null)!.iso}
          className="tabular shrink-0 text-xs text-muted-foreground"
        >
          {when === 'now' ? 'Just now' : `${when} ago`}
        </time>
      )}
      <ChevronRight
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground transition-colors duration-[120ms] group-hover:text-foreground"
        strokeWidth={1.75}
      />
    </>
  );
  return (
    <li>
      {row.groupId ? (
        <Link
          to="/g/$groupId"
          params={{ groupId: row.groupId }}
          search={{ card: row.card }}
          data-waiting-row
          data-waiting-chat={row.chatId}
          className={className}
        >
          {body}
        </Link>
      ) : (
        <Link
          to="/b/$botId/c/$chatId"
          params={{ botId: row.botId, chatId: row.chatId }}
          search={{ card: row.card, panel: panelSheet ? undefined : 'work' }}
          data-waiting-row
          data-waiting-chat={row.chatId}
          className={className}
        >
          {body}
        </Link>
      )}
      {(row.target.startsWith('escalation-') || row.target.startsWith('reconnect-')) && (
        <DismissReminder chatId={row.chatId} target={row.target} />
      )}
      {action}
    </li>
  );
}
