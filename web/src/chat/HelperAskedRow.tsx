import { useEffect, useState } from 'react';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { cn, keyed } from '@/lib';
import type { HelperAsked, Row } from '@/transcript';
import { helperHeading } from './helper-asked';

const opened = new Set<string>();

function webAddress(citation: string): URL | null {
  try {
    const url = new URL(citation);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

function citationLabel(url: URL): string {
  const path = url.pathname.replace(/\/$/, '');
  return `${url.hostname.replace(/^www\./, '')}${path}`;
}

function Citation({ citation }: { citation: string }) {
  const url = webAddress(citation);
  if (!url) {
    const own = citation.startsWith('entry:')
      ? 'This conversation'
      : citation.startsWith('artifact:')
        ? 'A saved file'
        : null;
    return own ? <span className="text-xs text-muted-foreground">{own}</span> : null;
  }
  return (
    <a
      href={url.href}
      title={url.href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-6 max-w-full items-center gap-0.5 rounded text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
    >
      <span className="truncate">{citationLabel(url)}</span>
      <ArrowUpRight aria-hidden className="size-3 shrink-0" strokeWidth={1.75} />
    </a>
  );
}

export function HelperReport({ helper }: { helper: HelperAsked }) {
  const report = helper.report;
  return (
    <div className="space-y-3 py-1">
      {report && (
        <>
          <p className="break-words whitespace-pre-wrap text-foreground/90">{report.summary}</p>
          {report.findings.length > 0 && (
            <ul className="space-y-2">
              {keyed(report.findings, (item) => item.citation).map(({ key, item: finding }) => (
                <li key={key} className="flex min-w-0 flex-col">
                  <span className="break-words text-foreground/90">{finding.text}</span>
                  <Citation citation={finding.citation} />
                </li>
              ))}
            </ul>
          )}
          {report.limitations.length > 0 && (
            <div className="space-y-0.5">
              <p className="text-xs font-medium text-muted-foreground">Could not check</p>
              <ul className="space-y-0.5 text-muted-foreground">
                {keyed(report.limitations, (limit) => limit).map(({ key, item: limit }) => (
                  <li key={key} className="break-words">
                    {limit}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      <div className="space-y-0.5">
        <p className="text-xs font-medium text-muted-foreground">Task</p>
        <p className="line-clamp-3 break-words text-muted-foreground" title={helper.goal}>
          {helper.goal}
        </p>
      </div>
    </div>
  );
}

export function HelperAskedRow({ row }: { row: Extract<Row, { kind: 'helper-asked' }> }) {
  const { helper } = row;
  const [open, setOpen] = useState(() => opened.has(row.key));
  const [now, tick] = useState(() => Date.now());
  const running = helper.status === 'running';
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const toggle = () => {
    if (open) opened.delete(row.key);
    else opened.add(row.key);
    setOpen(!open);
  };
  return (
    <div className="flex gap-3 pt-3" data-helper-asked data-row-key={row.key}>
      <div className="w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="flex h-7 max-w-full items-center gap-1.5 rounded-md text-sm text-muted-foreground transition-colors duration-[120ms] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
        >
          <ChevronRight
            aria-hidden
            className={cn(
              'size-3.5 shrink-0 transition-transform duration-[120ms]',
              open && 'rotate-90',
            )}
            strokeWidth={1.75}
          />
          <span className="tabular truncate">{helperHeading(helper, now)}</span>
        </button>
        {open && (
          <div className="mt-1 ml-[7px] border-l border-border pl-4 text-sm">
            <HelperReport helper={helper} />
          </div>
        )}
      </div>
    </div>
  );
}
