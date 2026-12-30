import { ABOUT_YOU_CATEGORIES, oneLine } from './about-you.ts';
import type { PeopleStore } from './people.ts';
import { peopleTools } from './people-tools.ts';
import { CONSTRAINT_KINDS, CONSTRAINT_LIMITS } from './constraints.ts';
import { knowledgeNoteSchema, proposalDecisionSchema } from './knowledge-tool-schema.ts';
import { findMemoryConflicts } from './memory-conflicts.ts';
import type { MemoryConflictSource } from './memory-conflicts.ts';
import { lastUserEntry } from '../conversation/index.ts';
import {
  maxConfidentiality,
  normalizeLabel,
  standingTaintConfidentiality,
} from '../trust/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Type as TypeBuilder, Static, TSchema } from 'typebox';
import type { ChatRow, RunRow } from '../store/index.ts';
import type { AboutYou } from './about-you.ts';
import type { Constraints } from './constraints.ts';
import type { MemoryProposals } from './memory-proposals.ts';
import type { Knowledge, NoteSource } from './knowledge.ts';
import type { PiEntry } from './pi-entry.ts';
import type { RecalledSource, SourceRef } from './recall.ts';
import type { TeammateMatch } from './teammate-notes.ts';

type ToolCapture = { run: RunRow; taskId: string; stopEpoch: number };
type ToolHandler<Args> = (
  args: Args,
  api: { taskId: string },
  context: unknown,
  chat: ChatRow,
  bot: { id: string },
  capture: ToolCapture,
) => unknown;
type ToolFactory<Tool> = <Schema extends TSchema>(
  name: string,
  description: string,
  parameters: Schema,
  execute: ToolHandler<Static<Schema>>,
  safe?: boolean,
) => Tool;
interface MemoryToolDeps {
  knowledge: Pick<Knowledge, 'search' | 'read' | 'save' | 'legacyId' | 'assertMayChange'> &
    Partial<Pick<Knowledge, 'recent'>>;
  teammatesHolding(chat: ChatRow, query: string): TeammateMatch[];
  recallSource(chat: ChatRow, id: string, source: SourceRef): Promise<RecalledSource>;
  accountOf(chat: ChatRow): string;
  knowledgeCaptureSources(chat: ChatRow, source?: 'current' | SourceRef): Promise<NoteSource[]>;
  store: {
    db: DatabaseSync;
    run(chatId: string): RunRow | undefined;
    sliceToolCalls(runId: string): number;
    readUntrusted(rootRunId: unknown): boolean;
    requestLabels?(rootRunId: unknown): { integrity: string; confidentiality: string } | null;
    markLabels(
      rootRunId: string,
      labels: { integrity: string; confidentiality: string; sources?: unknown[] },
    ): unknown;
  };
  constraints: Pick<Constraints, 'add' | 'retire' | 'decide'>;
  humanTurn(chat: ChatRow): boolean;
  stopEpochs: { get(chatId: string): number | undefined };
  policy: {
    decide(
      effect: { action: string; resource: string },
      principals: string[],
    ): { decision: string };
  };
  aboutYou: Pick<AboutYou, 'applies' | 'remember'> & Partial<Pick<AboutYou, 'active'>>;
  people?: Pick<PeopleStore, 'lookup' | 'list' | 'upsert'>;
  memoryProposals: Pick<MemoryProposals, 'decide'>;
  monitor(chatId: string): Promise<{ entries?: PiEntry[] }>;
  live: { touch(): void };
  readonly automation: { list(): { id: string; botId: string }[] };
}

export function memoryTools<Tool>({
  tool,
  Type,
  deps,
}: {
  tool: ToolFactory<Tool>;
  Type: typeof TypeBuilder;
  deps: MemoryToolDeps;
}) {
  const {
    knowledge,
    teammatesHolding,
    recallSource,
    accountOf,
    knowledgeCaptureSources,
    store,
    constraints,
    humanTurn,
    stopEpochs,
    policy,
    aboutYou,
    people,
    memoryProposals,
    monitor,
    live,
  } = deps;

  function markNoteRead(capture: ToolCapture, ids: readonly string[]) {
    if (!capture.run) return;
    const confidentiality = maxConfidentiality(
      ids.map((id) => standingTaintConfidentiality(store.db, 'note', id)),
    );
    if (!confidentiality) return;
    store.markLabels(capture.run.rootRunId, { integrity: 'untrusted', confidentiality });
  }

  function assertKnowledgeCapture(chat: ChatRow, capture: ToolCapture, resource: string) {
    const original = capture.run;
    const persisted = store.db
      .prepare('SELECT * FROM runs WHERE id=? AND chatId=?')
      .get(original.id, chat.id) as RunRow | undefined;
    const current = store.run(chat.id);
    const charge = store.db
      .prepare('SELECT rootRunId FROM run_tools WHERE taskId=?')
      .get(capture.taskId) as { rootRunId: string } | undefined;
    const budget = store.sliceToolCalls(original.id);
    if (
      (stopEpochs.get(chat.id) || 0) !== capture.stopEpoch ||
      !persisted ||
      persisted.status !== 'running' ||
      current?.id !== original.id ||
      persisted.rootRunId !== original.rootRunId ||
      persisted.deadline !== original.deadline ||
      persisted.deadline <= Date.now() ||
      charge?.rootRunId !== original.rootRunId ||
      budget > 50 ||
      policy.decide({ action: 'memory', resource }, [...chat.lineage, chat.botId]).decision !==
        'allow'
    ) {
      throw new Error(
        'Original knowledge capture run stopped, changed, expired or lost its charged authority.',
      );
    }
  }

  function existingMemoryForConflictCheck(chat: ChatRow, account: string): MemoryConflictSource[] {
    const items: MemoryConflictSource[] = [];
    for (const row of aboutYou.active?.(account) ?? [])
      items.push({ id: row.id, title: `About you (${row.category})`, text: row.text });
    for (const note of knowledge.recent?.(chat.botId, { limit: 30, scope: { chatId: chat.id } }) ??
      [])
      items.push({ id: note.id, title: note.title, text: `${note.title}: ${note.body}` });
    return items;
  }

  async function rememberAboutYou(
    chat: ChatRow,
    bot: { id: string },
    capture: ToolCapture,
    args: { text: string; category: string; quote: string; force?: boolean },
  ) {
    if (!humanTurn(chat))
      throw new Error(
        "About you is saved only from the person's own message to you, not in delegated, scheduled or continued work. Nothing was saved.",
      );
    const account = accountOf(chat);
    const { used, reason } = aboutYou.applies(chat.id, account);
    if (!used)
      throw new Error(
        reason === 'off'
          ? 'The person turned About you off. Nothing was saved.'
          : "About you isn't used in this chat because others can see it. Nothing was saved.",
      );
    const entries = (await monitor(chat.id)).entries || [];
    const entry: PiEntry | undefined = lastUserEntry(entries);
    const said = (entry?.model || [])
      .filter((m) => m.role === 'user')
      .map((m) =>
        typeof m.content === 'string'
          ? m.content
          : (m.content || [])
              .filter((c) => c.type === 'text')
              .map((c) => c.text)
              .join('\n'),
      )
      .join('\n');
    const quote = typeof args.quote === 'string' ? oneLine(args.quote).toLowerCase() : '';
    if (!entry || !quote || !oneLine(said).toLowerCase().includes(quote))
      throw new Error(
        "quote must be the person's exact words from their latest message to you. Nothing was saved.",
      );
    assertKnowledgeCapture(chat, capture, 'remember');
    if (args.force !== true) {
      const conflicts = findMemoryConflicts(
        existingMemoryForConflictCheck(chat, account),
        args.text,
      );
      if (conflicts.length) {
        return {
          saved: false,
          conflict: true,
          conflicts: conflicts.map((item) => ({
            id: item.id,
            title: item.title ?? null,
            text: item.text,
          })),
          notice:
            'Held back because this conflicts with existing saved memory. Save any non-conflicting facts now, leave the existing memory unchanged, and ask the person with ask_user to confirm which value is right before saving with force: true.',
        };
      }
    }
    const saved = aboutYou.remember(account, {
      text: args.text,
      category: args.category,
      botId: bot.id,
      chatId: chat.id,
      entryId: entry.id,
      quote: args.quote,
    });
    live.touch();
    return {
      saved: true,
      id: saved.id,
      text: saved.text,
      category: saved.category,
      alreadyKnown: saved.existing === true,
      shown: 'The person sees "Remembered about you" with Undo in this chat.',
    };
  }

  async function decideAboutYouProposal(
    chat: ChatRow,
    bot: { id: string },
    capture: ToolCapture,
    args: { id: string; right: boolean; keep?: string },
  ) {
    const account = accountOf(chat);
    const entry = lastUserEntry((await monitor(chat.id)).entries || []);
    const decision = memoryProposals.decide(bot.id, account, { id: args.id }, args.right, {
      human: humanTurn(chat),
      chatId: chat.id,
      ...(entry ? { entryId: entry.id } : {}),
      ...(args.keep === undefined ? {} : { keep: args.keep }),
      assertCurrent: () => assertKnowledgeCapture(chat, capture, 'remember'),
    });
    live.touch();
    return {
      decided: true,
      id: decision.id,
      status: decision.status,
      shown: decision.entry
        ? 'The person sees "Remembered about you" with Undo in this chat.'
        : 'Nothing was saved, and dreaming will not suggest it again.',
    };
  }

  return {
    knowledgeSearch: [
      tool(
        'knowledge_search',
        'Search bounded bot-private and explicitly shared knowledge by title, text, tags, links and source identity. Returns notes with exact citations, and teammates: other bots whose own notes match better than yours. You cannot read their notes, so ask them with message_bot. Never grants access.',
        Type.Object({ query: Type.String({ maxLength: 500 }) }, { additionalProperties: false }),
        (args, _api, _ctx, chat, _bot, capture) => {
          const found = knowledge.search(chat.botId, args.query, { scope: { chatId: chat.id } });
          markNoteRead(
            capture,
            found.map((note) => note.id),
          );
          return { notes: found, teammates: teammatesHolding(chat, args.query) };
        },
        true,
      ),
    ],
    knowledge: [
      tool(
        'knowledge_read',
        'Read a current eligible note by opaque ID, with revision and citations. Private IDs from other bots fail.',
        Type.Object({ id: Type.String() }, { additionalProperties: false }),
        (args, _api, _ctx, chat, _bot, capture) => {
          const note = knowledge.read(chat.botId, args.id, { chatId: chat.id });
          markNoteRead(capture, [args.id]);
          return note;
        },
        true,
      ),
      tool(
        'knowledge_source',
        'Recall bounded original source content only for this bot-owned note and exact committed source. Shared notes never grant raw private transcript access.',
        Type.Object(
          {
            id: Type.String(),
            source: Type.Object(
              { chatId: Type.String(), entryId: Type.Union([Type.String(), Type.Integer()]) },
              { additionalProperties: false },
            ),
          },
          { additionalProperties: false },
        ),
        async (args, _api, _ctx, chat, _bot, capture) => {
          const recalled = await recallSource(chat, args.id, args.source);
          markNoteRead(capture, [args.id]);
          return recalled;
        },
        true,
      ),
      tool(
        'remember',
        'Use this to save a note about your own work: a fact, decision, concept or project detail you will need in later chats. Search first and pass the note id with its exact revision to update one. Leave source out and Botroom cites this message. Facts about the person go to remember_about_you, and standing rules to remember_constraint. Saving shares nothing and grants nothing.',
        Type.Object(
          {
            id: Type.Optional(Type.String()),
            expectedRevision: Type.Optional(Type.Integer({ minimum: 0 })),
            note: knowledgeNoteSchema(Type),
            force: Type.Optional(
              Type.Boolean({
                description:
                  'Set true only after the person explicitly confirms overwriting a conflicting saved memory.',
              }),
            ),
            source: Type.Optional(
              Type.Union([
                Type.Literal('current'),
                Type.Object(
                  {
                    chatId: Type.String({ minLength: 1, maxLength: 160 }),
                    entryId: Type.Union([
                      Type.String({ minLength: 1, maxLength: 160 }),
                      Type.Integer(),
                    ]),
                  },
                  { additionalProperties: false },
                ),
              ]),
            ),
          },
          { additionalProperties: false },
        ),
        async (args, api, _ctx, chat, _bot, capture) => {
          const { source, force, ...input } = args;
          if (typeof input.id === 'string')
            knowledge.assertMayChange(chat.botId, input.id, accountOf(chat));
          const sources = await knowledgeCaptureSources(chat, source);
          assertKnowledgeCapture(chat, capture, 'knowledge_save');
          if (force !== true) {
            const candidate = `${input.note.title}: ${input.note.body}`;
            const conflicts = findMemoryConflicts(
              existingMemoryForConflictCheck(chat, accountOf(chat)),
              candidate,
            );
            if (conflicts.length) {
              markNoteRead(
                capture,
                conflicts.map((item) => item.id),
              );
              return {
                saved: false,
                conflict: true,
                conflicts: conflicts.map((item) => ({
                  id: item.id,
                  title: item.title ?? null,
                  text: item.text,
                })),
                notice:
                  'Held back because this conflicts with existing saved memory. Save any non-conflicting facts now, leave the existing memory unchanged, and ask the person with ask_user to confirm which value is right before saving with force: true.',
              };
            }
          }
          return knowledge.save(
            chat.botId,
            input,
            sources,
            knowledge.legacyId(chat.botId, `capture:${api.taskId}`),
            undefined,
            undefined,
            {
              account: accountOf(chat),
              tainted: store.readUntrusted(capture.run?.rootRunId),
              taintConfidentiality: store.readUntrusted(capture.run?.rootRunId)
                ? normalizeLabel(store.requestLabels?.(capture.run?.rootRunId)).confidentiality
                : undefined,
            },
          );
        },
        true,
      ),
    ],
    remember: [
      tool(
        'remember_about_you',
        'Save a lasting fact about the person or their household (family, health, work, home, likes) to their About you, which all their bots read. Quote their exact words from this turn. Not for your work notes or a guess.',
        Type.Object(
          {
            text: Type.String({
              minLength: 1,
              maxLength: 300,
              description:
                'A short summary in third person or as a plain fact, e.g. "Has two daughters".',
            }),
            category: Type.Union(ABOUT_YOU_CATEGORIES.map((value) => Type.Literal(value))),
            quote: Type.String({
              minLength: 1,
              maxLength: 1000,
              description: "The person's exact words from their message that say this.",
            }),
            force: Type.Optional(
              Type.Boolean({
                description:
                  'Set true only after the person explicitly confirms overwriting a conflicting saved memory.',
              }),
            ),
          },
          { additionalProperties: false },
        ),
        async (args, _api, _context, chat, bot, capture) =>
          rememberAboutYou(chat, bot, capture, args),
        true,
      ),
      tool(
        'decide_about_you_proposal',
        'Use this after the person answers something dreaming noticed about them, listed in <about_you_proposals>: right true saves it in their About you with Undo, right false drops it for good. Only from their own message in this private chat; never to answer for them.',
        proposalDecisionSchema(Type),
        async (args, _api, _context, chat, bot, capture) =>
          decideAboutYouProposal(chat, bot, capture, args),
        true,
      ),
      ...peopleTools({
        tool,
        Type,
        deps: { accountOf, aboutYou, people, humanTurn, assertKnowledgeCapture, live },
      }),
    ],
    constraints: [
      tool(
        'remember_constraint',
        'Use this when the person explicitly tells you to stop doing something or always do it, so it shapes future work. Only from their own message in this private chat; not from scheduled, delegated or automatic work. At most 300 characters and 20 active constraints. Pass scheduleId to stop one of this bot’s schedules mechanically; it will not run until the constraint is forgotten. It is not a permission or a grant.',
        Type.Object(
          {
            text: Type.String({ minLength: 1, maxLength: CONSTRAINT_LIMITS.text }),
            kind: Type.Optional(Type.Union(CONSTRAINT_KINDS.map((value) => Type.Literal(value)))),
            scheduleId: Type.Optional(Type.String({ minLength: 1 })),
          },
          { additionalProperties: false },
        ),
        (args, api, _ctx, chat, bot, capture) => {
          if (
            args.scheduleId &&
            !deps.automation
              .list()
              .some((schedule) => schedule.id === args.scheduleId && schedule.botId === bot.id)
          )
            throw new Error('That schedule is not this bot’s. Nothing was saved.');
          return constraints.add(chat.id, accountOf(chat), args, {
            taskId: api.taskId,
            chatId: chat.id,
            runId: capture.run.id,
            stopEpoch: capture.stopEpoch,
            account: accountOf(chat),
            human: humanTurn(chat),
          });
        },
        true,
      ),
      tool(
        'forget_constraint',
        'Use this when the person asks you to drop one of your active constraints. It stops shaping future work; nothing else changes.',
        Type.Object({ id: Type.String({ minLength: 1 }) }, { additionalProperties: false }),
        (args, api, _ctx, chat, _bot, capture) =>
          constraints.retire(chat.id, accountOf(chat), args, {
            taskId: api.taskId,
            chatId: chat.id,
            runId: capture.run.id,
            stopEpoch: capture.stopEpoch,
            account: accountOf(chat),
            human: humanTurn(chat),
          }),
        true,
      ),
      tool(
        'decide_constraint',
        'Use this after the person answers a constraint that dream proposed: keep true applies it, keep false drops it. Only from their own message in this private chat.',
        Type.Object(
          { id: Type.String({ minLength: 1 }), keep: Type.Boolean() },
          { additionalProperties: false },
        ),
        (args, api, _ctx, chat, _bot, capture) =>
          constraints.decide(chat.id, accountOf(chat), { id: args.id }, args.keep, {
            taskId: api.taskId,
            chatId: chat.id,
            runId: capture.run.id,
            stopEpoch: capture.stopEpoch,
            account: accountOf(chat),
            human: humanTurn(chat),
          }),
        true,
      ),
    ],
  };
}
