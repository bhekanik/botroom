import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import { GitMerge, Pencil, Plus, Trash2, Users } from 'lucide-react';
import {
  deletePerson,
  errorMessage,
  listPeople,
  mergePerson,
  upsertPerson,
  type PersonCard,
} from '@/data';
import {
  ConfirmDialog,
  Group,
  Help,
  InlineError,
  SectionTitle,
  SelectField,
  focusOnMount,
  useAction,
} from '@/forms';
import { PeopleWarning } from './PeopleWarning';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Empty, EmptyTitle, EmptyDescription } from '@/components/ui/empty';

function parseAliases(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function PersonForm({
  initial,
  busy,
  error,
  onCancel,
  onSave,
}: {
  initial?: PersonCard;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (input: {
    id?: string;
    displayName: string;
    relationship: string;
    aliases: string[];
    notes: string;
  }) => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState(initial?.displayName ?? '');
  const [relationship, setRelationship] = useState(initial?.relationship ?? '');
  const [aliases, setAliases] = useState(() => (initial?.aliases ?? []).join(', '));
  const [notes, setNotes] = useState(initial?.notes ?? '');

  return (
    <Group>
      <div className="flex flex-col gap-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="person-name" className="text-xs text-muted-foreground">
              Name
            </Label>
            <Input
              ref={focusOnMount}
              id="person-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Thandi"
              disabled={busy}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="person-rel" className="text-xs text-muted-foreground">
              Relationship
            </Label>
            <Input
              id="person-rel"
              type="text"
              value={relationship}
              onChange={(e) => setRelationship(e.target.value)}
              placeholder="e.g. sister, manager, neighbour"
              disabled={busy}
            />
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="person-aliases" className="text-xs text-muted-foreground">
            Aliases or nicknames (comma-separated)
          </Label>
          <Input
            id="person-aliases"
            type="text"
            value={aliases}
            onChange={(e) => setAliases(e.target.value)}
            placeholder="e.g. Thands, my sister"
            disabled={busy}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="person-notes" className="text-xs text-muted-foreground">
            Notes
          </Label>
          <Textarea
            id="person-notes"
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="What your bots should know about them…"
            disabled={busy}
            className="resize-y"
          />
        </div>
        <PeopleWarning message={error} />
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            disabled={busy || !displayName.trim()}
            onClick={() =>
              void onSave({
                ...(initial ? { id: initial.id } : {}),
                displayName: displayName.trim(),
                relationship: relationship.trim(),
                aliases:
                  initial && aliases === initial.aliases.join(', ')
                    ? initial.aliases
                    : parseAliases(aliases),
                notes: notes.trim(),
              })
            }
          >
            {initial ? 'Save changes' : 'Add person'}
          </Button>
        </div>
      </div>
    </Group>
  );
}

function PersonRow({
  person,
  others,
  error,
  busy,
  onEdit,
  onMerge,
  onDelete,
}: {
  person: PersonCard;
  others: PersonCard[];
  error: string | null;
  busy: boolean;
  onEdit: (button: HTMLButtonElement) => void;
  onMerge: (target: PersonCard) => void;
  onDelete: () => void;
}) {
  const [merging, setMerging] = useState(false);
  const [targetId, setTargetId] = useState('');
  const target = others.find((other) => other.id === targetId);

  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-start justify-between gap-3 max-sm:flex-col max-sm:gap-1">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground max-sm:wrap-anywhere">
              {person.displayName}
            </span>
            {person.relationship && (
              <Badge variant="secondary" className="bg-accent text-muted-foreground">
                {person.relationship}
              </Badge>
            )}
            <span className="text-xs text-muted-foreground">
              {person.mentionCount === 1 ? '1 mention' : `${person.mentionCount} mentions`}
            </span>
          </div>
          {person.aliases.length > 0 && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              Also known as: {person.aliases.join(', ')}
            </p>
          )}
          {person.notes && (
            <p className="mt-1 whitespace-pre-wrap text-sm text-foreground/90">{person.notes}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1 max-sm:self-end">
          <Button
            variant="outline"
            disabled={busy}
            onClick={(e) => onEdit(e.currentTarget as HTMLButtonElement)}
            aria-label={`Edit ${person.displayName}`}
          >
            <Pencil aria-hidden className="size-3.5" />
          </Button>
          {others.length > 0 && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setTargetId('');
                setMerging((prev) => !prev);
              }}
              aria-label={`Merge ${person.displayName}`}
            >
              <GitMerge aria-hidden className="size-3.5" />
            </Button>
          )}
          <Button
            variant="outline"
            disabled={busy}
            onClick={onDelete}
            aria-label={`Forget ${person.displayName}`}
          >
            <Trash2 aria-hidden className="size-3.5" />
          </Button>
        </div>
      </div>
      {merging && others.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border/70 bg-muted/30 p-2 text-xs">
          <Label htmlFor={`merge-${person.id}`}>Same person as</Label>
          <SelectField
            id={`merge-${person.id}`}
            size="sm"
            disabled={busy}
            value={targetId}
            onChange={setTargetId}
            placeholder="Choose a person"
            options={others.map((other) => ({
              value: other.id,
              label: `${other.displayName}${other.relationship ? ` (${other.relationship})` : ''}`,
            }))}
            className="w-auto max-w-56"
          />
          <Button
            size="xs"
            disabled={busy || !target}
            onClick={() => {
              if (target) onMerge(target);
            }}
          >
            Review merge
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => setMerging(false)}>
            Cancel
          </Button>
        </div>
      )}
      <PeopleWarning message={error} />
    </div>
  );
}

function usePeople(search: string, enabled = true) {
  return useQuery({
    queryKey: ['people', search],
    enabled,
    queryFn: ({ signal }) => listPeople(search, signal),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
    refetchOnWindowFocus: false,
  });
}
function PeopleStatus({
  list,
  search,
  onClear,
}: {
  list: ReturnType<typeof usePeople>;
  search: string;
  onClear: () => void;
}) {
  return (
    <>
      {list.isError && (
        <Group>
          <div className="flex items-center justify-between gap-2 p-4">
            <InlineError message={errorMessage(list.error, 'Couldn’t load people.')} />
            <Button variant="outline" onClick={() => void list.refetch()}>
              Try again
            </Button>
          </div>
        </Group>
      )}
      {list.isPending && (
        <p role="status" className="px-4 py-6 text-sm text-muted-foreground">
          Loading people…
        </p>
      )}
      {list.isSuccess &&
        list.data.people.length === 0 &&
        (search ? (
          <Group>
            <div className="flex items-center justify-between gap-2 p-4">
              <p role="status">No matching people</p>
              <Button variant="outline" onClick={onClear}>
                Clear search
              </Button>
            </div>
          </Group>
        ) : (
          <Group>
            <Empty>
              <Users aria-hidden className="size-6 text-muted-foreground" strokeWidth={1.5} />
              <EmptyTitle>No people saved yet</EmptyTitle>
              <EmptyDescription>
                Add people in your life — or tell any bot about them — and all your bots share who
                they are in your private chats.
              </EmptyDescription>
            </Empty>
          </Group>
        ))}
    </>
  );
}

function useDirectory(search: string) {
  const client = useQueryClient();
  const directory = usePeople('');
  const matches = usePeople(search, !!search);
  const list = search ? matches : directory;
  const targets = directory.data?.people ?? [];
  const refresh = () => client.invalidateQueries({ queryKey: ['people'] });
  const people = list.data?.people ?? [];
  const ready = list.isSuccess && !list.isFetching && directory.isSuccess && !directory.isFetching;
  return { status: directory.isError ? directory : list, targets, people, refresh, ready };
}

export function PeopleSection() {
  const [query, setQuery] = useState('');
  const [editor, setEditor] = useState<PersonCard | 'new' | null>(null);
  const [removal, setRemoval] = useState<{ person: PersonCard; target?: PersonCard } | null>(null);
  const [removalId, setRemovalId] = useState<string | null>(null);
  const action = useAction();
  const search = query.trim();
  const { status, targets, people, refresh, ready } = useDirectory(search);
  const busy = !!action.pending;
  const locked = busy || !!editor || !ready;
  const opener = useRef<HTMLButtonElement | null>(null);
  const searchField = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const button = opener.current;
    if (editor || !button) return;
    (button.isConnected && !button.disabled ? button : searchField.current)?.focus();
    opener.current = null;
  }, [editor]);
  const edit = (person: PersonCard | 'new' | null, trigger?: HTMLButtonElement) => {
    if (trigger) opener.current = trigger;
    action.setError(null);
    setRemovalId(null);
    setEditor(person);
  };

  async function save(input: Parameters<typeof upsertPerson>[0]) {
    const saved = await action.run('save', async () => {
      await upsertPerson(input);
      await refresh();
    });
    if (saved) setEditor(null);
  }

  async function confirmRemoval() {
    if (!removal) return;
    const { person, target } = removal;
    setRemoval(null);
    setRemovalId(person.id);
    const changed = await action.run('remove', () =>
      target ? mergePerson(person.id, target.id) : deletePerson(person.id),
    );
    if (changed) await refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      <SectionTitle>People</SectionTitle>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-52 flex-1 flex-col gap-1">
          <Label htmlFor="people-search" className="text-xs text-muted-foreground">
            Search people
          </Label>
          <Input
            ref={searchField}
            id="people-search"
            type="search"
            disabled={busy}
            value={query}
            onChange={(e) => {
              setRemovalId(null);
              setQuery(e.target.value);
            }}
            placeholder="Filter by name, alias, or relationship…"
          />
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={locked}
          onClick={(e) => edit('new', e.currentTarget as HTMLButtonElement)}
        >
          <Plus aria-hidden className="size-3.5" strokeWidth={1.75} />
          Add person
        </Button>
      </div>
      {editor && (
        <PersonForm
          key={editor === 'new' ? 'new' : editor.id}
          initial={editor === 'new' ? undefined : editor}
          busy={busy}
          error={action.error}
          onCancel={() => edit(null)}
          onSave={save}
        />
      )}
      <PeopleStatus list={status} search={search} onClear={() => setQuery('')} />
      {people.length > 0 && (
        <Group title="People your bots know">
          <div className="divide-y divide-border/70">
            {people.map((person) => (
              <PersonRow
                key={person.id}
                person={person}
                others={targets.filter((other) => other.id !== person.id)}
                busy={locked}
                error={person.id === removalId ? action.error : null}
                onEdit={(button) => edit(person, button)}
                onMerge={(target) => setRemoval({ person, target })}
                onDelete={() => setRemoval({ person })}
              />
            ))}
          </div>
        </Group>
      )}
      {removal && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setRemoval(null);
          }}
          title={
            removal.target
              ? `Merge ${removal.person.displayName} into ${removal.target.displayName}?`
              : `Forget ${removal.person.displayName}?`
          }
          description={
            removal.target
              ? `${removal.target.displayName} keeps their name and any relationship already saved. Botroom combines the notes and aliases and removes the separate record for ${removal.person.displayName}.`
              : 'Botroom deletes this person’s saved details, aliases and notes. Your conversations stay as they are.'
          }
          confirmLabel={removal.target ? 'Merge people' : 'Forget person'}
          cancelLabel="Cancel"
          onConfirm={() => void confirmRemoval()}
        />
      )}
      <Help>
        Shared across all of your bots in your private chats, never in shared or group chats.
        Renaming a person automatically keeps their previous name as an alias.
      </Help>
    </div>
  );
}
