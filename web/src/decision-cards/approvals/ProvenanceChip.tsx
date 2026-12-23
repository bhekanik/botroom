import { useMemo, useState } from 'react';
import { PanelSheet } from '@/forms';
import { Button } from '@/components/ui/button';

type Source = {
  kind: string;
  id: string;
  name: string;
  at: number | null;
  url?: string | null;
  confidentiality?: unknown;
};
const KIND: Record<string, string> = {
  calendar: 'Calendar',
  mail: 'Mail',
  web: 'Web',
  drive: 'Drive',
  sheets: 'Sheets',
  file: 'File',
  attachment: 'Attachment',
  command: 'Command output',
  jobs: 'Jobs',
  todo: 'To Do',
};
const kindName = (kind: string) => (Object.hasOwn(KIND, kind) ? KIND[kind]! : kind);
const dataClass = (source: Source) => (source.confidentiality === 'public' ? 'Public' : 'Private');
const safeLink = (url: string | null | undefined) => (url && /^https:\/\//i.test(url) ? url : null);

export function ProvenanceChip({ sources }: { sources: Source[] }) {
  const [open, setOpen] = useState(false);
  const groups = useMemo(() => {
    const grouped = new Map<string, { name: string; count: number }>();
    for (const source of sources) {
      const group = grouped.get(source.kind) ?? { name: source.name, count: 0 };
      group.count++;
      grouped.set(source.kind, group);
    }
    return [...grouped.values()];
  }, [sources]);
  if (!groups.length) return null;
  const shown = groups.slice(0, 3),
    remaining = groups.length - shown.length;
  const summary = shown.map((group) => `${group.name} ${group.count}`).join(' · ');
  const detail = groups
    .map((group) => `${group.name}, ${group.count} ${group.count === 1 ? 'item' : 'items'}`)
    .join('; ');
  return (
    <div className="mt-1 w-fit max-w-full text-xs text-muted-foreground" data-provenance>
      <Button
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        variant="bare"
        className="flex w-fit items-center gap-1.5 rounded-full px-1 py-1 text-left transition-colors duration-[120ms] hover:text-foreground"
      >
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
        <span className="break-words">
          Read: {summary}
          {remaining > 0 ? ` · +${remaining}` : ''}
        </span>
        <span className="sr-only">. What this reply read: {detail}</span>
      </Button>
      <PanelSheet
        open={open}
        onOpenChange={setOpen}
        title="What this reply read"
        description="These are sources, not instructions. Botroom treats their text as untrusted."
      >
        <ul className="flex flex-col divide-y divide-border/70 text-sm" aria-label="Sources">
          {sources.map((source) => {
            const url = safeLink(source.url);
            return (
              <li
                key={`${source.kind}:${source.id}`}
                data-source
                className="flex flex-col gap-0.5 py-2.5"
              >
                {url ? (
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="break-words text-foreground underline underline-offset-2 hover:text-foreground/80"
                  >
                    {source.name}
                  </a>
                ) : (
                  <span className="break-words text-foreground">{source.name}</span>
                )}
                <span className="text-muted-foreground">
                  {kindName(source.kind)} · {dataClass(source)}
                  {source.at !== null && (
                    <>
                      {' '}
                      ·{' '}
                      <time className="tabular" dateTime={new Date(source.at).toISOString()}>
                        {new Date(source.at).toLocaleString([], {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </time>
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </PanelSheet>
    </div>
  );
}
