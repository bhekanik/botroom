import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib';
import {
  newRequestId,
  exportKnowledge,
  forgetNote,
  rebuildKnowledge,
  searchKnowledge,
  shareNote,
  panelSnapshot,
  type Bot,
  type Note,
} from '@/data';
import { useToast } from '@/components';
import { useWorkspace } from '@/workspace-context';
import { Confirm } from '../Confirm';
import { Disclosure, Group, Mono, Problem } from '@/forms';
import { Empty, Section, TextAction } from '../rows';
import { useBusyAction as useAction } from '@/forms';
import { NoteSheet, RestoreSheet, SupersedeSheet } from './MemorySheets';
import { ReadingNow } from './ReadingNow';
import { MemoryToolbar } from './MemoryToolbar';
import { DreamSection } from '../details/DreamSection';

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

type Sheet =
  | { kind: 'note'; note: Note | null }
  | { kind: 'supersede'; note: Note }
  | { kind: 'restore' }
  | null;

export function MemoryTab({ bot, linked }: { bot: Bot; linked?: string | undefined }) {
  const { state, chatId, refresh, loadingChat } = useWorkspace();
  const toast = useToast();
  const snapshot = panelSnapshot(state);
  const [query, setQuery] = useState('');
  const q = useDebounced(query.trim(), 250);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [forgetting, setForgetting] = useState<Note | null>(null);
  const tools = useAction();
  const { notes, searching, failed, searchProblem } = useKnowledgeSearch(
    chatId,
    q,
    snapshot.knowledge,
  );
  if (loadingChat)
    return (
      <p role="status" className="px-1 text-sm text-muted-foreground">
        Loading memory…
      </p>
    );
  if (!chatId) return <Empty>Talk to {bot.name} first to see what it remembers.</Empty>;
  const missing = !!linked && !snapshot.knowledge.some((n) => n.id === linked);

  const { exportNotes, rebuild, share } = memoryTools(chatId, tools, refresh, toast.show, () =>
    setQuery(''),
  );

  return (
    <div className="flex flex-col gap-4">
      <MemoryToolbar
        query={query}
        onQuery={setQuery}
        onNew={() => setSheet({ kind: 'note', note: null })}
        onRestore={() => setSheet({ kind: 'restore' })}
        onExport={() => void exportNotes()}
        onRebuild={() => void rebuild()}
      />
      <Problem>{tools.problem || searchProblem}</Problem>

      <ReadingNow
        bot={bot}
        record={state.compactions.find((item) => item.status === 'recorded') ?? null}
        zone={state.settings.timezone}
        technical={state.context?.technical}
      />

      {missing && (
        <p role="status" className="px-1 text-sm text-muted-foreground">
          That note is not in {bot.name}’s memory any more.
        </p>
      )}
      <MemoryNotes
        botName={bot.name}
        query={q}
        failed={failed}
        searching={searching}
        notes={notes}
        linked={linked}
        busy={tools.busy}
        onEdit={(note) => setSheet({ kind: 'note', note })}
        onShare={(note) => void share(note)}
        onSupersede={(note) => setSheet({ kind: 'supersede', note })}
        onForget={setForgetting}
      />

      <DreamSection bot={bot} />

      <NoteSheet
        bot={bot}
        chatId={chatId}
        note={sheet?.kind === 'note' ? sheet.note : null}
        open={sheet?.kind === 'note'}
        onOpenChange={(o) => {
          if (!o) setSheet(null);
        }}
        onSaved={() => setQuery('')}
      />
      <SupersedeSheet
        chatId={chatId}
        note={sheet?.kind === 'supersede' ? sheet.note : null}
        candidates={snapshot.knowledge}
        open={sheet?.kind === 'supersede'}
        onOpenChange={(o) => {
          if (!o) setSheet(null);
        }}
        onSaved={() => setQuery('')}
      />
      <RestoreSheet
        chatId={chatId}
        open={sheet?.kind === 'restore'}
        onOpenChange={(o) => {
          if (!o) setSheet(null);
        }}
      />
      <Confirm
        open={!!forgetting}
        onOpenChange={(o) => {
          if (!o) setForgetting(null);
        }}
        title="Forget this note?"
        confirmLabel="Forget"
        description={`“${forgetting?.title ?? ''}” won’t be used in ${bot.name}’s future answers. Past chat transcripts stay as they are.`}
        onConfirm={async () => {
          if (forgetting) {
            await forgetNote(chatId, forgetting.id, { expectedRevision: forgetting.revision });
            setQuery('');
            await refresh();
          }
        }}
      />
    </div>
  );
}

function useKnowledgeSearch(chatId: string | null, q: string, knowledge: Note[]) {
  const knowledgeVersion = knowledge.map((n) => `${n.id}@${n.revision}`).join(',');
  const search = useQuery<Note[]>({
    queryKey: ['knowledge', chatId, q, knowledgeVersion],
    placeholderData: (previous, query) =>
      query?.queryKey[1] === chatId && query?.queryKey[2] === q ? previous : undefined,
    queryFn: ({ signal }) => searchKnowledge(chatId!, q, signal).then((r) => r.notes),
    enabled: !!chatId && !!q,
    retry: false,
  });
  const notes = q ? (search.data ?? []) : knowledge;
  const searching = !!q && search.isFetching && !search.data;
  return { notes, searching, failed: search.isError, searchProblem: search.error?.message ?? '' };
}

function MemoryNotes({
  botName,
  query: q,
  failed,
  searching,
  notes,
  linked,
  busy,
  onEdit,
  onShare,
  onSupersede,
  onForget,
}: {
  botName: string;
  query: string;
  failed: boolean;
  searching: boolean;
  notes: Note[];
  linked: string | undefined;
  busy: boolean;
  onEdit: (note: Note) => void;
  onShare: (note: Note) => void;
  onSupersede: (note: Note) => void;
  onForget: (note: Note) => void;
}) {
  const title = q
    ? `Notes matching “${q}”`
    : `Knowledge${notes.length ? ` (${notes.length})` : ''}`;
  if (searching)
    return (
      <Section title={title}>
        <p className="px-1 text-sm text-muted-foreground" aria-busy="true">
          Searching…
        </p>
      </Section>
    );
  if (notes.length)
    return (
      <Section title={title}>
        <Group>
          {notes.map((note) => (
            <NoteRow
              key={`${note.id}:${note.id === linked}`}
              note={note}
              linked={note.id === linked}
              busy={busy}
              onEdit={() => onEdit(note)}
              onShare={() => onShare(note)}
              onSupersede={() => onSupersede(note)}
              onForget={() => onForget(note)}
            />
          ))}
        </Group>
      </Section>
    );
  return (
    <Section title={title}>
      {q && failed ? null : (
        <p className="px-1 text-xs leading-relaxed text-muted-foreground">
          {q ? 'No matching notes.' : `${botName} hasn’t saved any notes yet.`} Sensitive older
          material stays private and isn’t searchable.
        </p>
      )}
    </Section>
  );
}

function memoryTools(
  chatId: string,
  tools: ReturnType<typeof useAction>,
  refresh: () => Promise<unknown>,
  show: ReturnType<typeof useToast>['show'],
  resetQuery: () => void,
) {
  const exportNotes = () =>
    tools.run(async () => {
      const bundle = await exportKnowledge(chatId);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(bundle)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'botroom-knowledge.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    });
  const rebuild = () =>
    tools.run(async () => {
      await rebuildKnowledge(chatId);
      await refresh();
      show('Index rebuilt');
    });
  const share = (note: Note) =>
    tools.run(async () => {
      await shareNote(chatId, note.id, {
        expectedRevision: note.revision,
        requestId: newRequestId(),
      });
      resetQuery();
      await refresh();
      show('Sharing review is in this chat. Nothing is shared until you approve it.');
    });

  return { exportNotes, rebuild, share };
}

const KINDS: Record<string, string> = {
  fact: 'Fact',
  concept: 'Idea',
  project: 'Project',
  synthesis: 'Summary',
};
const titled = (word: string) =>
  word
    .replace(/[-_]+/g, ' ')
    .trim()
    .replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
function noteMeta(note: Pick<Note, 'type' | 'tags'>): string {
  const kind = Object.hasOwn(KINDS, note.type)
    ? KINDS[note.type]
    : note.type
      ? titled(note.type)
      : '';
  const tags = note.tags
    .map((tag) => titled(tag.split('/').filter(Boolean).at(-1) ?? tag))
    .filter(Boolean);
  return [kind, tags.join(', ')].filter(Boolean).join(' · ');
}

function NoteRow({
  note,
  linked,
  busy,
  onEdit,
  onShare,
  onSupersede,
  onForget,
}: {
  note: Note;
  linked: boolean;
  busy: boolean;
  onEdit: () => void;
  onShare: () => void;
  onSupersede: () => void;
  onForget: () => void;
}) {
  const [expanded, setExpanded] = useState<boolean>();
  const open = expanded ?? linked;
  const head = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!linked) return;
    head.current?.scrollIntoView({ block: 'nearest' });
    head.current?.focus({ preventScroll: true });
  }, [linked]);
  const raw = [note.type, note.tags.join(', ')].filter(Boolean).join(' · ');
  const meta = noteMeta(note);
  const hasTags = note.tags.length > 0;
  return (
    <div>
      <button
        ref={head}
        type="button"
        onClick={() => setExpanded(!open)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-accent/60"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-90',
          )}
          strokeWidth={1.75}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{note.title || 'Untitled note'}</span>
            {note.scope && note.scope !== 'private' && (
              <span className="shrink-0 rounded-full bg-accent px-1.5 text-[11px] text-muted-foreground">
                {note.scope}
              </span>
            )}
          </span>
          {hasTags && (
            <span className="truncate text-xs text-muted-foreground" title={raw}>
              {note.tags.join(', ')}
            </span>
          )}
        </span>
        {meta && !hasTags && (
          <span
            className="shrink-0 rounded-md bg-background/75 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground"
            title={raw}
          >
            {meta}
          </span>
        )}
      </button>
      {open && (
        <div className="flex flex-col gap-2 border-t border-border/70 px-3.5 py-3">
          <p className="whitespace-pre-wrap text-sm">{note.body}</p>
          <Disclosure summary="Provenance and links">
            <Mono>
              {JSON.stringify(
                {
                  citation: note.citation,
                  revision: note.revision,
                  observed: note.observed,
                  eventTime: note.eventTime,
                  claim: note.claim,
                  confidence: note.confidence,
                  sources: note.sources,
                  links: note.links,
                },
                null,
                2,
              )}
            </Mono>
          </Disclosure>
          {note.editable ? (
            <div className="flex flex-wrap justify-end gap-0.5">
              <TextAction onClick={onEdit} disabled={busy}>
                Edit
              </TextAction>
              <TextAction onClick={onShare} disabled={busy}>
                Share review
              </TextAction>
              <TextAction onClick={onSupersede} disabled={busy}>
                Supersede
              </TextAction>
              <TextAction destructive onClick={onForget} disabled={busy}>
                Forget
              </TextAction>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              A reviewed shared note. Only the bot that wrote it can change it.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
