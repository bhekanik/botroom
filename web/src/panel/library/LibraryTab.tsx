import {
  groupTitle,
  removeLibrary,
  deleteLibraryRequest,
  resourcePath,
  age,
  dateInfo,
  bytesLabel,
  type Bot,
} from '@/data';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, FileText, FolderOpen, MoreHorizontal } from 'lucide-react';
import { isPdf, PdfPreview, useToast } from '@/components';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useWorkspace } from '@/workspace-context';
import { Confirm } from '../Confirm';
import { LoadFailed, Section } from '../rows';
import { Group } from '@/forms';
import { isShown, usePages } from '@/bot-pages';
import { PagesGroup } from './PagesGroup';
import { libraryQuery, projectRow, useLibraryCount } from './library-query';

const DAY = 86_400_000;

type Item = ReturnType<typeof projectRow> & { group: string | null };

function groupArtifacts<T extends { created: number | null }>(
  items: readonly T[],
  zone: string | null,
  now = Date.now(),
): { label: string; items: T[] }[] {
  const today = dateInfo(now, zone)?.key;
  const groups = { Today: [] as T[], 'This week': [] as T[], Earlier: [] as T[] };
  for (const item of [...items].sort((a, b) => (b.created ?? 0) - (a.created ?? 0))) {
    const created = item.created ?? 0;
    if (dateInfo(created, zone)?.key === today) groups.Today.push(item);
    else if (now - created < 7 * DAY) groups['This week'].push(item);
    else groups.Earlier.push(item);
  }
  return Object.entries(groups)
    .filter(([, list]) => list.length)
    .map(([label, list]) => ({ label, items: list }));
}

export function LibraryTab({ bot }: { bot: Bot }) {
  const { state, openChat } = useWorkspace();
  const [remove, setRemove] = useState<Item | null>(null);
  const [clear, setClear] = useState<Item | null>(null);
  const chats = state.chats.filter((c) => c.botId === bot.id);
  const query = useQuery(libraryQuery(bot.id, useLibraryCount(bot)));
  const groupOf = (id: string) => {
    const groupId = chats.find((c) => c.id === id)?.groupId;
    const group = state.groups.find((g) => g.id === groupId);
    return group
      ? groupTitle(group, (id) => state.bots.find((b) => b.id === id)?.name ?? 'A bot')
      : null;
  };
  const items: Item[] = (query.data ?? []).map((a) => ({ ...a, group: groupOf(a.chatId) }));
  const loading = query.isPending;
  const pages = usePages(bot.id);
  const noPages = pages.isSuccess && !pages.data.pages.some(isShown);

  const groups = groupArtifacts(items, state.settings.timezone);
  return (
    <div className="flex flex-col gap-5">
      <PagesGroup bot={bot} />
      {groups.map((group) => (
        <Section key={group.label} title={group.label}>
          <Group>
            {group.items.map((item) => (
              <ArtifactRow
                key={item.id}
                item={item}
                onOpenChat={() => openChat(bot.id, item.chatId)}
                onRemove={
                  item.mine
                    ? () => {
                        setRemove(item);
                      }
                    : null
                }
                onClear={
                  item.mine && item.request
                    ? () => {
                        setClear(item);
                      }
                    : null
                }
              />
            ))}
          </Group>
        </Section>
      ))}
      {!items.length && noPages && !loading && !query.isError && (
        <div className="flex min-h-[240px] flex-col items-center justify-center gap-2 px-6 text-center">
          <span
            aria-hidden
            className="flex size-10 items-center justify-center rounded-full bg-muted/65 text-muted-foreground"
          >
            <FolderOpen className="size-5" strokeWidth={1.6} />
          </span>
          <p className="text-sm font-medium text-foreground">No files yet</p>
          <p className="max-w-[240px] text-xs leading-relaxed text-muted-foreground">
            Files {bot.name} finds or makes appear here.
          </p>
        </div>
      )}
      {(loading || (!items.length && !query.isError && pages.isPending)) && (
        <p className="px-1 text-sm text-muted-foreground" aria-busy="true">
          Looking through {bot.name}’s chats…
        </p>
      )}
      {query.isError && (
        <LoadFailed onRetry={() => void query.refetch()} retrying={query.isFetching}>
          Couldn’t load {bot.name}’s files.
        </LoadFailed>
      )}
      <LibraryDialogs
        bot={bot}
        removing={remove}
        clearing={clear}
        onCloseRemove={() => setRemove(null)}
        onCloseClear={() => setClear(null)}
        refetch={query.refetch}
      />
    </div>
  );
}

function LibraryDialogs({
  bot,
  removing,
  clearing,
  onCloseRemove,
  onCloseClear,
  refetch,
}: {
  bot: Bot;
  removing: Item | null;
  clearing: Item | null;
  onCloseRemove: () => void;
  onCloseClear: () => void;
  refetch: () => Promise<unknown>;
}) {
  const { state } = useWorkspace();
  const toast = useToast();
  const [tried, setTried] = useState(false);
  return (
    <>
      <Confirm
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setTried(false);
            onCloseRemove();
          }
        }}
        title={`Remove ${removing?.name ?? 'this file'}?`}
        confirmLabel={tried ? 'Try again' : 'Remove'}
        description={removing && removeCopy(removing, bot.name)}
        onConfirm={async () => {
          if (!removing) return;
          try {
            await removeLibrary(removing.id, { context: state.attention?.context ?? '' });
          } catch (error) {
            setTried(true);
            throw error;
          }
          await refetch();
        }}
      />
      <Confirm
        open={clearing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setTried(false);
            onCloseClear();
          }
        }}
        title={`Delete ${clearing?.request === 1 ? 'the item' : `all ${clearing?.request} items`} this request made?`}
        confirmLabel={tried ? 'Try again' : 'Delete'}
        description={
          clearing && (
            <>
              This moves{' '}
              {clearing.request === 1
                ? clearing.name
                : `${clearing.name} and the other ${(clearing.request ?? 1) - 1} ${(clearing.request ?? 1) === 2 ? 'item' : 'items'} the same request made`}{' '}
              to the trash in your Google Drive or deletes {clearing.request === 1 ? 'it' : 'them'}{' '}
              from your calendar, and takes {clearing.request === 1 ? 'it' : 'them'} out of{' '}
              {bot.name}’s Library. A file can be restored from the trash in Drive.
            </>
          )
        }
        onConfirm={async () => {
          if (!clearing) return;
          const receipt = await deleteLibraryRequest(clearing.id, {
            context: state.attention?.context ?? '',
          }).catch(async (error) => {
            setTried(true);
            await refetch();
            throw error;
          });
          await refetch();
          const deletedWords = `${receipt.deleted} ${receipt.deleted === 1 ? 'item' : 'items'} deleted`;
          if (receipt.failed) {
            setTried(true);
            throw new Error(
              `${deletedWords}. ${receipt.failed} failed. Try again when the computer with the Google sign-in is online.`,
            );
          }
          toast.show(deletedWords);
        }}
      />
    </>
  );
}

function removeCopy(item: Item, botName: string) {
  if (item.url)
    return (
      <>
        This removes the link to {item.name} from {botName}’s Library, and {botName} won’t add it
        back on its own. The file itself stays where it is, in {item.source || 'its own place'}.
      </>
    );
  if (item.kind === 'job')
    return (
      <>
        This hides {item.name} from {botName}’s Library for you. Nothing is deleted: the file stays
        with the computer job that made it, and anyone else who can see the chat still sees it here.
      </>
    );
  return (
    <>
      This deletes this saved copy of {item.name} from {botName}’s Library for good. The chat it
      came from, its messages and everything else {botName} has stay as they are.
    </>
  );
}

function ArtifactRow({
  item,
  onOpenChat,
  onRemove,
  onClear,
}: {
  item: Item;
  onOpenChat: () => void;
  onRemove: (() => void) | null;
  onClear: (() => void) | null;
}) {
  const href = item.url ?? resourcePath('artifact', item.id);
  const opens = item.url
    ? { target: '_blank', rel: 'noopener noreferrer' }
    : { download: item.name };
  const Icon = item.url ? ExternalLink : FileText;
  const label = (
    <>
      <span className="truncate text-base">{item.name}</span>
      <span className="truncate text-xs text-muted-foreground">
        {item.url ? item.source || 'Link' : bytesLabel(item.bytes)}
        {item.group && ` · ${item.group}`}
        {item.inputEntryId !== undefined && ' · Only you'}
      </span>
    </>
  );
  const labelClass = 'flex min-w-0 flex-1 flex-col text-left outline-none focus-visible:underline';
  return (
    <div className="group flex h-12 items-center gap-3 px-3.5 transition-colors duration-[120ms] hover:bg-accent/60">
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
      {!item.url && isPdf(item.name) ? (
        <PdfPreview name={item.name} href={href} className={labelClass}>
          {label}
        </PdfPreview>
      ) : (
        <a href={href} {...opens} className={labelClass}>
          {label}
        </a>
      )}
      <span className="tabular shrink-0 text-xs text-muted-foreground">{age(item.created)}</span>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label={`More for ${item.name}`}
              className="flex size-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground aria-expanded:bg-accent"
            >
              <MoreHorizontal className="size-4" strokeWidth={1.75} />
            </button>
          }
        />
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuItem render={<a href={href} {...opens} />}>
            {item.url ? `Open in ${item.source || 'a new tab'}` : 'Download'}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onOpenChat}>Open in chat</DropdownMenuItem>
          {onRemove && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                className="min-h-12 md:min-h-8"
                onClick={onRemove}
              >
                Remove from Library
              </DropdownMenuItem>
            </>
          )}
          {onClear && (
            <DropdownMenuItem
              variant="destructive"
              className="min-h-12 md:min-h-8"
              onClick={onClear}
            >
              Delete everything this request made
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
