import { useState } from 'react';
import { FileText, MoreHorizontal } from 'lucide-react';
import { useToast } from '@/components';
import { age, errorMessage, type Bot } from '@/data';
import { copyText } from '@/transcript';
import { cn } from '@/lib';
import {
  openableUrl,
  pageLine,
  isShown,
  usePageActions,
  usePages,
  PageConfirm,
  PageMenu,
  type Page,
} from '@/bot-pages';
import { LoadFailed, Section } from '../rows';
import { Group } from '@/forms';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { FieldError } from '@/components/ui/field';

export function PagesGroup({ bot }: { bot: Bot }) {
  const query = usePages(bot.id);
  const actions = usePageActions();
  const toast = useToast();
  const [deleting, setDeleting] = useState<Page | null>(null);
  const [manualCopy, setManualCopy] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const pages = (query.data?.pages ?? []).filter(isShown);
  if (!pages.length && !query.isError) return null;

  const fail = (what: string) => (error: unknown) =>
    setProblem(`Couldn’t ${what}. ${errorMessage(error)}`);
  return (
    <Section title="Pages">
      {query.isError && (
        <LoadFailed onRetry={() => void query.refetch()} retrying={query.isFetching}>
          Couldn’t load {bot.name}’s pages.
        </LoadFailed>
      )}
      {pages.length > 0 && (
        <Group>
          {pages.map((page) => (
            <PageRow
              key={page.id}
              page={page}
              networkAllowed={query.data?.networkAllowed ?? true}
              onCopy={() =>
                void copyText(page.url).then((ok) => {
                  if (ok) {
                    setManualCopy(null);
                    toast.show('Link copied');
                  } else {
                    setManualCopy(page.url);
                    toast.show('Couldn’t copy. Select the link below to copy it.');
                  }
                })
              }
              onVisibility={(next) => {
                setProblem('');
                actions.setVisibility(page.id, next).catch(fail('change who can open this page'));
              }}
              onKeep={(keep) => {
                setProblem('');
                actions
                  .setKeep(page.id, keep)
                  .catch(fail(keep ? 'keep this page' : 'let this page expire'));
              }}
              onAskDelete={() => setDeleting(page)}
            />
          ))}
        </Group>
      )}
      {manualCopy && (
        <div className="flex flex-col gap-1 px-1">
          <Label className="text-xs text-muted-foreground" htmlFor="manual-page-link">
            Copy this link
          </Label>
          <Input
            id="manual-page-link"
            readOnly
            value={manualCopy}
            onFocus={(event) => event.currentTarget.select()}
            className="font-mono text-xs"
          />
        </div>
      )}
      {problem && <FieldError className="px-1">{problem}</FieldError>}
      <PageConfirm
        ask={deleting ? 'delete' : null}
        botName={bot.name}
        version={null}
        onClose={() => setDeleting(null)}
        onDelete={() => (deleting ? actions.remove(deleting.id) : Promise.resolve())}
      />
    </Section>
  );
}

function PageRow({
  page,
  networkAllowed,
  onCopy,
  onVisibility,
  onKeep,
  onAskDelete,
}: {
  page: Page;
  networkAllowed: boolean;
  onCopy: () => void;
  onVisibility: Parameters<typeof PageMenu>[0]['onVisibility'];
  onKeep: (keep: boolean) => void;
  onAskDelete: () => void;
}) {
  const expired = page.status === 'expired';
  const href = expired ? null : openableUrl(page.url);
  return (
    <div className="flex h-14 items-center gap-3 px-3.5 transition-colors duration-[120ms] hover:bg-accent/60">
      <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-w-0 flex-1 flex-col outline-none focus-visible:underline"
        >
          <span className="truncate text-base">{page.title}</span>
          <span className="truncate text-xs text-muted-foreground">{pageLine(page)}</span>
        </a>
      ) : (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn('truncate text-base', expired && 'text-muted-foreground')}>
            {page.title}
          </span>
          <span className="truncate text-xs text-muted-foreground">{pageLine(page)}</span>
        </span>
      )}
      <span className="tabular shrink-0 text-xs text-muted-foreground">{age(page.updated)}</span>
      {expired ? (
        <span aria-hidden className="size-7 shrink-0" />
      ) : (
        <PageMenu
          where="library"
          canManage
          visibility={page.visibility}
          networkAllowed={networkAllowed}
          keep={page.keep}
          {...(href ? { openHref: href } : {})}
          trigger={
            <Button aria-label={`More for ${page.title}`} variant="ghost" size="icon-sm">
              <MoreHorizontal className="size-4" strokeWidth={1.75} />
            </Button>
          }
          onCopy={onCopy}
          onVisibility={onVisibility}
          onKeep={onKeep}
          onAskDelete={onAskDelete}
        />
      )}
    </div>
  );
}
