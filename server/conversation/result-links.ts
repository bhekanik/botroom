import { toolEffect } from '../policy/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { RunRow, Store } from '../store/index.ts';
import type { PiEntry, PiMessage, PiPart } from './record/pi-entry.ts';

export type UncheckedLink = { entryId: PiEntry['id']; url: string; readFailed?: boolean };
export type UncheckedLinkMark = { url: string; readFailed?: unknown };
type BrowseArguments = { action?: { type?: unknown; op?: unknown } } | undefined;
export type LinkCheckOptions = {
  given?: readonly unknown[];
  made?: readonly unknown[];
  priorPersonInput?: (runId: string | undefined) => boolean;
  sourceText?: readonly unknown[];
};
type SourceNote = { title: unknown; body: unknown };
export type ResultLinkCheckDeps = {
  store: Pick<Store, 'db' | 'thread' | 'chat' | 'log'>;
  monitor: (
    chatId: string,
  ) => Promise<{ entries?: PiEntry[] | null }> | { entries?: PiEntry[] | null };
  requesters: { root(rootRunId: string): string };
  rawEntries: (chatId: string) => Promise<PiEntry[]>;
  privateOwner: (chatId: string) => string | null | undefined;
  aboutYou: {
    applies(chatId: string, account: string): { used: unknown };
    promptBlock(account: string): string;
  };
  policy: { decide(effect: ReturnType<typeof toolEffect>, bots: string[]): { decision: string } };
  knowledge: {
    records(): SourceNote[];
    eligible(botId: string, note: SourceNote, scope: { chatId: string }): unknown;
  };
  resultLinks: Pick<ResultLinks, 'note'>;
  live: { touch(): unknown };
  isPersonRequestRun: (runId: string) => boolean;
  originOf: (runId: string) => string | undefined;
  readonly closing: unknown;
  readonly reminderRequests: { words(rootRunId: string): { words?: unknown } };
};

const LINK = /https?:\/\/[^\s<>"'`)\]]+/gi;
const MARKDOWN_LINK =
  /!?\[([^\]\n]*)\]\((https?:\/\/[^\s<>"'`)\]]+)\)|`(https?:\/\/[^\s<>"'`)\]]+)`|(https?:\/\/[^\s<>"'`)\]]+)/gi;

export function linkKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.replace(/[.,;:!?)\]}]+$/, ''));
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    url.hash = '';
    return `${url.host.toLowerCase().replace(/^www\./, '')}${url.pathname.replace(/\/+$/, '')}${url.search}`.toLowerCase();
  } catch {
    return null;
  }
}

const textOf = (content: PiMessage['content']): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .filter((part) => part?.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('\n')
      : '';
const linksIn = (text: unknown): string[] =>
  [...String(text ?? '').matchAll(LINK)].map((match) => match[0].replace(/[.,;:!?)\]}]+$/, ''));

function* requestEntries<Entry extends PiEntry>(
  entries: Iterable<Entry>,
  runIds: Iterable<string>,
): Generator<Entry> {
  const runs = new Set<string | undefined>(runIds);
  let inRequest = false;
  for (const entry of entries) {
    if (entry.kind === 'botroom.input') inRequest = runs.has(entry.data?.runId);
    if (inRequest) yield entry;
  }
}

const MISSING_PAGE = /\banswered (?:404|410)\b/i;

export function unverifiedLinks(
  entries: readonly PiEntry[],
  runIds: Iterable<string>,
  { given = [], made = [], priorPersonInput = () => false, sourceText = [] }: LinkCheckOptions = {},
): UncheckedLink[] {
  const request = [...requestEntries(entries, runIds)];
  const messages = request.flatMap((entry) =>
    (entry.model ?? []).map((message) => ({ entry, message })),
  );
  const results = new Map(
    messages
      .filter(({ message }) => message.role === 'toolResult')
      .map(({ message }) => [message.toolCallId, message]),
  );
  const failed = new Set<string | null>(),
    missing = new Set<string | null>(),
    opened = new Set<string | null>();
  const read = new Set(given.map(linkKey));
  for (const text of sourceText) for (const link of linksIn(text)) read.add(linkKey(link));
  const first = request[0];
  if (first)
    for (const entry of entries) {
      if (entry === first) break;
      if (entry.kind !== 'botroom.input') continue;
      const links = (entry.model ?? []).flatMap((message) =>
        message.role === 'user' ? linksIn(textOf(message.content)) : [],
      );
      if (links.length && priorPersonInput(entry.data?.runId))
        for (const link of links) read.add(linkKey(link));
    }
  for (const { message } of messages) {
    if (message.role === 'user' || (message.role === 'toolResult' && !message.isError))
      for (const link of linksIn(textOf(message.content))) read.add(linkKey(link));
    if (message.role === 'assistant')
      for (const part of (message.content ?? []) as PiPart[]) {
        if (part?.type !== 'toolCall' || !results.has(part.id)) continue;
        const isPageRead =
          part.name === 'web_read' ||
          (part.name === 'cloud_action' &&
            (part.arguments as BrowseArguments)?.action?.type === 'browse' &&
            (part.arguments as BrowseArguments)!.action!.op === 'open');
        const result = results.get(part.id)!;
        const isMissing =
          isPageRead && !!result.isError && MISSING_PAGE.test(textOf(result.content));
        for (const link of linksIn(JSON.stringify(part.arguments ?? {}))) {
          const key = linkKey(link);
          if (result.isError) {
            if (isPageRead) {
              failed.add(key);
              if (isMissing) missing.add(key);
            }
          } else {
            read.add(key);
            if (isPageRead) opened.add(key);
          }
        }
      }
  }
  const refs = made
    .filter((ref): ref is string => typeof ref === 'string' && ref.length >= 6)
    .map((ref) => ref.toLowerCase());
  const out: UncheckedLink[] = [];
  for (const { entry, message } of messages) {
    if (message.role !== 'assistant' || message.errorMessage) continue;
    const seen = new Set<string>();
    for (const url of linksIn(textOf(message.content))) {
      const key = linkKey(url);
      if (!key || seen.has(key)) continue;
      const traced = read.has(key) || refs.some((ref) => key.includes(ref));
      const confirmedMissing = missing.has(key) && !opened.has(key);
      const readFailed = failed.has(key) && !opened.has(key);
      if (!confirmedMissing && traced) continue;
      seen.add(key);
      out.push({ entryId: entry.id, url, ...(readFailed ? { readFailed } : {}) });
    }
  }
  return out;
}

export function markUncheckedLinks(text: string, links: readonly UncheckedLinkMark[]): string;
export function markUncheckedLinks(text: unknown, links: readonly UncheckedLinkMark[]): unknown;
export function markUncheckedLinks(text: unknown, links: readonly UncheckedLinkMark[]): unknown {
  const unchecked = new Map(
    links.map((link) => [linkKey(link.url), link.readFailed ? 'could not open' : 'not checked']),
  );
  if (!unchecked.size || typeof text !== 'string') return text;
  return text.replace(
    MARKDOWN_LINK,
    (
      whole: string,
      label: string | undefined,
      named: string | undefined,
      code: string | undefined,
      bare: string | undefined,
    ) => {
      const url = named ?? code ?? bare!.replace(/[.,;:!?)\]}]+$/, '');
      const status = unchecked.get(linkKey(url));
      if (!status) return whole;
      const address = `\`${url}\``;
      if (named && label) return `${label} (${address}, ${status})`;
      return `${address} (${status})${bare?.slice(url.length) ?? ''}`;
    },
  );
}

export function annotateLinks<Entry extends PiEntry>(
  entries: Entry[],
  removals: Map<string, UncheckedLinkMark[]> | null | undefined,
): Entry[] {
  if (!removals?.size) return entries;
  return entries.map((entry) => {
    const urls = removals.get(String(entry.id));
    if (!urls?.length) return entry;
    return {
      ...entry,
      model: (entry.model ?? []).map((message) =>
        message.role !== 'assistant' || !Array.isArray(message.content)
          ? message
          : {
              ...message,
              content: message.content.map((part) =>
                part?.type === 'text'
                  ? { ...part, text: markUncheckedLinks(part.text, urls) }
                  : part,
              ),
            },
      ),
    };
  });
}

export class ResultLinks {
  declare db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS result_link_removals (
      chatId TEXT NOT NULL, entryId TEXT NOT NULL, url TEXT NOT NULL, rootRunId TEXT NOT NULL, created INTEGER NOT NULL,
      readFailed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (chatId, entryId, url))`);
    if (
      !(
        db.prepare('PRAGMA table_info(result_link_removals)').all() as Array<{ name: string }>
      ).some((column) => column.name === 'readFailed')
    ) {
      db.exec('ALTER TABLE result_link_removals ADD COLUMN readFailed INTEGER NOT NULL DEFAULT 0');
    }
  }
  note(chatId: string, rootRunId: string, links: Iterable<UncheckedLink>) {
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO result_link_removals(chatId,entryId,url,rootRunId,created,readFailed) VALUES (?,?,?,?,?,?)',
    );
    for (const { entryId, url, readFailed } of links)
      insert.run(chatId, String(entryId), url, rootRunId, Date.now(), readFailed ? 1 : 0);
  }
  removals(chatId: string): Map<string, Array<{ url: string; readFailed: number }>> {
    const map = new Map<string, Array<{ url: string; readFailed: number }>>();
    for (const { entryId, ...link } of this.db
      .prepare('SELECT entryId,url,readFailed FROM result_link_removals WHERE chatId=?')
      .all(chatId) as Array<{ entryId: string; url: string; readFailed: number }>) {
      const list = map.get(entryId);
      if (list) list.push(link);
      else map.set(entryId, [link]);
    }
    return map;
  }
}

export function createResultLinkCheck(deps: ResultLinkCheckDeps) {
  const {
    store,
    monitor,
    requesters,
    rawEntries,
    privateOwner,
    aboutYou,
    policy,
    knowledge,
    resultLinks,
    live,
    isPersonRequestRun,
    originOf,
  } = deps;
  async function checkResultLinks(chatId: string, run: Pick<RunRow, 'id' | 'rootRunId'>) {
    try {
      if (store.thread(chatId)?.kind !== 'desk' || !isPersonRequestRun(run.id)) return;
      const runIds = (
        store.db.prepare('SELECT id FROM runs WHERE rootRunId=?').all(run.rootRunId) as Array<{
          id: string;
        }>
      ).map((row) => row.id);
      const given = (
        store.db
          .prepare("SELECT value FROM run_given_addresses WHERE rootRunId=? AND kind='address'")
          .all(run.rootRunId) as Array<{ value: string }>
      ).map((row) => row.value);
      const made = (
        store.db
          .prepare('SELECT itemRef FROM created_items WHERE rootRunId=? AND itemRef IS NOT NULL')
          .all(run.rootRunId) as Array<{ itemRef: string }>
      ).map((row) => row.itemRef);
      if (!unverifiedLinks((await monitor(chatId)).entries ?? [], runIds, { given, made }).length)
        return;
      const account = requesters.root(run.rootRunId);
      const priorPersonInput = (id: string | undefined) =>
        typeof id === 'string' &&
        !!account &&
        requesters.root(id) === account &&
        originOf(id) === 'owner' &&
        deps.reminderRequests.words(id).words === 'person';
      const entries = await rawEntries(chatId);
      const sourceText: unknown[] = [];
      if (account && privateOwner(chatId) === account) {
        if (aboutYou.applies(chatId, account).used) sourceText.push(aboutYou.promptBlock(account));
        const { botId, lineage } = store.chat(chatId);
        if (
          policy.decide(toolEffect('knowledge_read', {}), [...lineage, botId]).decision === 'allow'
        ) {
          for (const note of knowledge.records()) {
            if (knowledge.eligible(botId, note, { chatId })) sourceText.push(note.title, note.body);
          }
        }
      }
      const links = unverifiedLinks(entries, runIds, { given, made, priorPersonInput, sourceText });
      if (!links.length || deps.closing) return;
      resultLinks.note(chatId, run.rootRunId, links);
      live.touch();
    } catch (error) {
      if (!deps.closing)
        store.log(
          chatId,
          'error',
          `Couldn’t check this reply’s links: ${(error as { message?: string }).message}`,
        );
    }
  }
  return { checkResultLinks };
}
