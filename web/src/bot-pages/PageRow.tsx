import { useEffect, useRef } from 'react';
import { ArrowUpRight, FileText } from 'lucide-react';
import { cn } from '@/lib';
import { expiryText, openableUrl, type Page } from './page-model';
import { usePages } from './page-api';

const ROW = 'mt-2 flex h-11 items-center gap-2.5 rounded-[10px] border border-border px-3';

export function PageRowView({
  title,
  page,
  gone,
}: {
  title: string;
  page: Page | null;
  gone: 'deleted' | 'making it…' | null;
}) {
  const href = page && page.status === 'live' ? openableUrl(page.url) : null;
  const inert = page?.status === 'expired' ? expiryText(page).toLowerCase() : gone;
  const body = (
    <>
      <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
      <span
        className={cn('min-w-0 truncate text-base font-medium', inert && 'text-muted-foreground')}
      >
        {title}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {inert ? `Page · ${inert}` : 'Page'}
      </span>
      {href && (
        <span className="ml-auto flex shrink-0 items-center gap-1 text-sm text-foreground">
          Open
          <ArrowUpRight aria-hidden className="size-3.5" strokeWidth={1.75} />
        </span>
      )}
    </>
  );
  if (!href)
    return (
      <div className={ROW} data-page-row="gone">
        {body}
      </div>
    );
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-page-row="live"
      aria-label={`${title}, page, open in a new tab`}
      className={cn(
        ROW,
        'transition-colors duration-[120ms] hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none',
      )}
    >
      {body}
    </a>
  );
}

export function PublishedPageRow({
  botId,
  pageId,
  title,
}: {
  botId: string;
  pageId: string;
  title: string;
}) {
  const query = usePages(botId);
  const found = query.data?.pages.find((p) => p.id === pageId) ?? null;
  const looked = useRef(false);
  useEffect(() => {
    if (query.data && !found && !looked.current && !query.isFetching) {
      looked.current = true;
      void query.refetch();
    }
  }, [query, found]);
  const settled =
    query.isSuccess &&
    (!found || found.status === 'deleted') &&
    looked.current &&
    !query.isFetching;
  return (
    <PageRowView
      title={found?.title || title}
      page={found && found.status !== 'deleted' ? found : null}
      gone={settled ? 'deleted' : null}
    />
  );
}

export function CardPageRow({ botId, callId }: { botId: string; callId: string }) {
  const query = usePages(botId);
  const page =
    query.data?.pages.find((p) => p.fromCall === callId && p.status !== 'deleted') ?? null;
  return page ? <PageRowView title={page.title} page={page} gone={null} /> : null;
}
