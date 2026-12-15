import { useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookUser, Download, Plus } from 'lucide-react';
import {
  newRequestId,
  addAboutYou,
  errorMessage,
  exportAboutYou,
  setAboutYouEnabled,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { EntryForm } from './AboutYouEntryForm';
import { EntryRow } from './AboutYouEntryRow';
import { aboutYouKey, categoryLabel, groupByCategory } from './about-you-data';
import { aboutYouQuery } from './settings-queries';
import {
  Group,
  Help,
  InlineError,
  LinkRow,
  Row,
  SectionTitle,
  groupAction,
  quietButton,
  type Option,
} from '@/forms';
import { useAction } from '@/forms';

export function AboutYouSection() {
  const { refresh } = useWorkspace();
  const client = useQueryClient();
  const toast = useToast();
  const query = useQuery(aboutYouQuery);
  const action = useAction();
  const [adding, setAdding] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const reload = async () => {
    await client.invalidateQueries({ queryKey: aboutYouKey });
    await refresh();
  };
  const data = query.data;
  const sensitive = new Set(data?.sensitiveCategories);
  const options: Option[] = (data?.categories.length ? data.categories : ['other']).map(
    (value) => ({ value, label: categoryLabel(value) }),
  );

  const forgotten = () => {
    toast.show('Forgotten. Your bots no longer use it.');
    headingRef.current?.focus();
  };
  const exportMarkdown = () =>
    void action.run('export', async () => {
      const { markdown } = await exportAboutYou();
      const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'about-you.md';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    });

  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>About you</SectionTitle>
      {!data ? (
        <Group title="About you">
          <Row label="About you" help={query.isPending ? 'Loading…' : 'Couldn’t load About you.'}>
            {!query.isPending && (
              <button type="button" className={quietButton} onClick={() => void query.refetch()}>
                Try again
              </button>
            )}
          </Row>
        </Group>
      ) : (
        <>
          <AboutYouSwitch enabled={data.enabled} action={action} reload={reload} />
          <div className="-mb-5 flex min-h-7 items-center justify-between gap-3 px-1">
            <h3
              ref={headingRef}
              tabIndex={-1}
              className="text-sm font-medium text-muted-foreground outline-none"
            >
              What your bots know
            </h3>
            <div className="flex items-center gap-1">
              {data.entries.length > 0 && (
                <button
                  type="button"
                  className={groupAction}
                  disabled={!!action.pending}
                  onClick={exportMarkdown}
                >
                  <Download aria-hidden className="size-3.5" strokeWidth={1.75} />
                  Export
                </button>
              )}
              <button
                type="button"
                className={groupAction}
                disabled={adding}
                onClick={() => setAdding(true)}
              >
                <Plus aria-hidden className="size-3.5" strokeWidth={1.75} />
                Add something
              </button>
            </div>
          </div>
          {adding && (
            <Group>
              <EntryForm
                options={options}
                action={action}
                actionKey="add"
                submitLabel="Save"
                onCancel={() => setAdding(false)}
                onSubmit={(text, category) =>
                  action
                    .run('add', async () => {
                      await addAboutYou({ text, category, actionId: newRequestId() });
                      await reload();
                    })
                    .then((saved) => {
                      if (saved) setAdding(false);
                    })
                }
              />
            </Group>
          )}
          {data.entries.length === 0 && !adding && (
            <Group>
              <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
                <BookUser aria-hidden className="size-6 text-muted-foreground" strokeWidth={1.5} />
                <p className="text-base">Nothing yet</p>
                <p className="max-w-sm text-sm text-muted-foreground">
                  When you tell a bot something about yourself, like that you’re vegetarian, it’s
                  saved here and all your bots know it in your own chats.
                </p>
              </div>
            </Group>
          )}
          <InlineError message={action.error ?? (query.error ? query.error.message : null)} />
          {groupByCategory(data.entries, data.categories).map((group) => (
            <Group
              key={group.category}
              title={categoryLabel(group.category)}
              action={sensitive.has(group.category) ? <SensitiveLabel /> : undefined}
            >
              {group.entries.map((entry) => (
                <EntryRow
                  key={entry.id}
                  entry={entry}
                  data={data}
                  options={options}
                  action={action}
                  reload={reload}
                  onForgotten={forgotten}
                />
              ))}
            </Group>
          ))}
          {data.entries.length > 0 && (
            <Help>
              Bots save something here when you tell them about yourself, and say “Remembered about
              you” in the chat with Undo. Your model provider receives it with every message in your
              own chats.
            </Help>
          )}
        </>
      )}
      <BotMemoryLink />
    </div>
  );
}

function AboutYouSwitch({
  enabled,
  action,
  reload,
}: {
  enabled: boolean;
  action: ReturnType<typeof useAction>;
  reload: () => Promise<void>;
}) {
  const client = useQueryClient();
  const [choice, setChoice] = useState<{ enabled: boolean; error?: string } | null>(null);
  const setEnabled = (next: boolean) =>
    void action.run('enabled', async () => {
      setChoice({ enabled: next });
      try {
        const saved = await setAboutYouEnabled(next);
        await client.cancelQueries({ queryKey: aboutYouKey });
        client.setQueryData<typeof saved>(
          aboutYouKey,
          (current) => current && { ...current, enabled: saved.enabled },
        );
      } catch (error) {
        setChoice({ enabled: next, error: errorMessage(error) });
        return;
      }
      setChoice(null);
      await reload();
    });

  return (
    <Group>
      <Row
        label="Use About you in my chats"
        labelFor="about-you-enabled"
        help="All your bots read this in your own chats, so they know you. Never in chats other people can see."
        below={
          <>
            {choice?.error && (
              <div className="flex items-center gap-2">
                <InlineError message={choice.error} />
                <button
                  type="button"
                  className={quietButton}
                  disabled={!!action.pending}
                  onClick={() => setEnabled(choice.enabled)}
                >
                  Try again
                </button>
              </div>
            )}
          </>
        }
      >
        <Switch
          id="about-you-enabled"
          checked={choice && !choice.error ? choice.enabled : enabled}
          disabled={!!action.pending}
          aria-busy={action.pending === 'enabled'}
          onCheckedChange={setEnabled}
        />
      </Row>
    </Group>
  );
}

function BotMemoryLink() {
  const { state, botId } = useWorkspace();
  const navigate = useNavigate();
  const target = botId ? state.bots.find((bot) => bot.id === botId) : state.bots[0];
  if (!target) return null;
  const open = () => {
    if (botId)
      void navigate({
        to: '.',
        search: (previous) => ({ ...previous, settings: undefined, panel: 'memory' }),
      });
    else
      void navigate({ to: '/b/$botId', params: { botId: target.id }, search: { panel: 'memory' } });
  };
  return (
    <Group>
      <LinkRow
        label={`What ${target.name} remembers`}
        help="To see another bot’s notes, open Memory in its panel."
        onClick={open}
      />
    </Group>
  );
}

function SensitiveLabel() {
  return (
    <Tooltip>
      <TooltipTrigger
        type="button"
        className="cursor-default rounded-full bg-accent px-2 py-0.5 text-xs text-muted-foreground"
      >
        Sensitive
      </TooltipTrigger>
      <TooltipContent>
        Personal. Used only in your own chats, never where others can see.
      </TooltipContent>
    </Tooltip>
  );
}
