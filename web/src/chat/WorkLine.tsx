import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib';
import type { Row } from '@/transcript';
import { useWorkspace } from '@/workspace-context';
import { WorkLineDetails } from './WorkLineDetails';
import { Button } from '@/components/ui/button';

const opened = new Map<string, boolean>();

export function WorkLine({ row }: { row: Extract<Row, { kind: 'work' }> }) {
  const { card } = useWorkspace();
  const [, force] = useState(0);
  const { detail } = row;
  const chosen = opened.get(row.key);
  const linked = !!card?.startsWith('cost-') && detail.runIds.includes(card.slice('cost-'.length));
  const open = row.working || linked || (chosen ?? false);
  useEffect(() => {
    if (linked) opened.set(row.key, true);
  }, [linked, row.key]);
  const toggle = () => {
    opened.set(row.key, !chosen);
    force((n) => n + 1);
  };
  return (
    <div
      id={detail.runIds[0] ? `cost-${detail.runIds[0]}` : undefined}
      tabIndex={-1}
      data-work-line
      data-run-cost={detail.runIds[0]}
      data-row-key={row.key}
      className="flex gap-3 rounded-[8px] pt-3 outline-none"
    >
      <div className="w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <Button
          onClick={toggle}
          aria-expanded={open}
          disabled={row.working}
          variant="quiet"
          className="h-7 max-w-full gap-1.5"
        >
          <ChevronRight
            aria-hidden
            className={cn(
              'size-3.5 shrink-0 transition-transform duration-[120ms]',
              open && 'rotate-90',
            )}
            strokeWidth={1.75}
          />
          <span className="tabular truncate">{row.summary}</span>
        </Button>
        {detail.runIds.slice(1).map((id) => (
          <span key={id} id={`cost-${id}`} hidden />
        ))}
        {open && <WorkLineDetails detail={detail} />}
      </div>
    </div>
  );
}
