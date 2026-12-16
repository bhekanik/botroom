import { mkdirSync } from 'node:fs';

import { recordRecoveredCard } from '../policy/index.ts';

import {
  initializeStandingTaint,
  sensitive,
  setStandingTaint,
  type Confidentiality,
} from '../trust/index.ts';

import type { DatabaseSync } from 'node:sqlite';

import type { Store } from '../store/index.ts';

import type {
  KnowledgeNote,
  SharePolicy,
  NoteReader,
  NoteSource,
  NoteView,
  NoteContent,
  SaveInput,
  DreamReceipt,
  PreparedNote,
  KnowledgeStatus,
  ShareEffect,
  ReviewReceipt,
  SharePayload,
} from './knowledge-types.ts';

import { knowledgeLegacyId, knowledgeEncode, knowledgeDecode } from './knowledge-markdown.ts';

import {
  knowledgeRemoveBot,
  knowledgeNotes,
  knowledgeReleaseChats,
  knowledgeRecords,
  knowledgeRebuild,
  knowledgePublishMarkdown,
  knowledgeFile,
  knowledgeRemoveNote,
} from './knowledge-files.ts';

import { fields, hash, text, personalKey, object } from './knowledge-content.ts';

import { knowledgeSearch } from './knowledge-search.ts';

import { knowledgePrepare, knowledgeRetire, knowledgeRetirement } from './knowledge-revisions.ts';

import { knowledgeSharing } from './knowledge-state.ts';

export { KNOWLEDGE_SCOPES } from './knowledge-state.ts';

export { knowledgeLifecycle } from './knowledge-state.ts';

export { knowledgeSharing } from './knowledge-state.ts';

export type { KnowledgeStatus } from './knowledge-types.ts';

export type { KnowledgeScope } from './knowledge-types.ts';

export type { NoteSource } from './knowledge-types.ts';

export type { NoteLink } from './knowledge-types.ts';

export type { NoteContent } from './knowledge-types.ts';

export type { ReviewReceipt } from './knowledge-types.ts';

export type { DreamReceipt } from './knowledge-types.ts';

export type { KnowledgeNote } from './knowledge-types.ts';

export type { NoteView } from './knowledge-types.ts';

export type { NoteReader } from './knowledge-types.ts';

export type { SaveInput } from './knowledge-types.ts';

export type { PreparedNote } from './knowledge-types.ts';

export type { SharePayload } from './knowledge-types.ts';

export class Knowledge {
  declare store: Store;
  declare db: DatabaseSync;
  declare directory: string;
  declare fault: (point: string) => void;
  declare decoded: Map<string, { signature: string; note: KnowledgeNote }>;
  declare policy: SharePolicy;
  declare permits?: (note: KnowledgeNote, scope: NoteReader) => boolean;
  declare mayChange?: (note: KnowledgeNote, account: string) => boolean;
  declare owns?: (account: string, botId: string) => boolean;
  constructor(
    store: Store,
    directory: string,
    { fault = () => {} }: { fault?: (point: string) => void } = {},
  ) {
    this.store = store;
    this.db = store.db;
    initializeStandingTaint(this.db);
    this.directory = directory;
    this.fault = fault;
    this.decoded = new Map();
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS knowledge_index(id TEXT PRIMARY KEY, botId TEXT NOT NULL, revision INTEGER NOT NULL, record TEXT NOT NULL);
      -- The generation fence (docs/blueprint/11-dream.md "The staged copy"): every change to a note file moves it, so a dream pass
      -- that read the store at one generation knows a live writer changed memory before it publishes.
      CREATE TABLE IF NOT EXISTS knowledge_store(id INTEGER PRIMARY KEY CHECK(id=1), generation INTEGER NOT NULL);
      INSERT OR IGNORE INTO knowledge_store VALUES (1,0);
      -- Derived from the note files, like knowledge_index: rebuilt at boot, after each publish and on demand (docs/blueprint/10-memory.md).
      CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
        id UNINDEXED, bot_id UNINDEXED, title, tags, body,
        tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3');`);
    this.rebuild();
  }
  legacyId(botId: string, key: string): string {
    return knowledgeLegacyId(botId, key);
  }
  encode(note: KnowledgeNote): string {
    return knowledgeEncode(note);
  }
  decode(markdown: unknown): KnowledgeNote {
    return knowledgeDecode(this, markdown);
  }
  removeBot(botId: string): number {
    return knowledgeRemoveBot(this, botId);
  }

  releaseChats(
    chatIds: string[],
    keepWithout: (note: KnowledgeNote, rest: NoteSource[]) => boolean,
  ): { changed: number; removed: number } {
    return knowledgeReleaseChats(this, chatIds, keepWithout);
  }

  records(): KnowledgeNote[] {
    return knowledgeRecords(this);
  }
  notes(): readonly KnowledgeNote[] {
    return knowledgeNotes(this);
  }
  rebuild(notes = this.records()) {
    return knowledgeRebuild(this, notes);
  }
  generation(): number {
    return (
      this.db.prepare('SELECT generation FROM knowledge_store WHERE id=1').get() as {
        generation: number;
      }
    ).generation;
  }
  bump() {
    this.db.prepare('UPDATE knowledge_store SET generation=generation+1 WHERE id=1').run();
  }
  publish(note: KnowledgeNote): KnowledgeNote {
    this.publishMarkdown(this.encode(note));
    return note;
  }
  publishMarkdown(markdown: string, input1: { rebuild?: boolean } = {}): KnowledgeNote {
    return knowledgePublishMarkdown(this, markdown, input1);
  }
  file(id: string): string | null {
    return knowledgeFile(this, id);
  }
  removeNote(id: string): void {
    return knowledgeRemoveNote(this, id);
  }
  eligible(botId: string, note: KnowledgeNote, scope?: NoteReader): boolean {
    return (
      note.status === 'active' &&
      (note.botId === botId || note.scope === 'shared') &&
      note.sensitivity !== 'sensitive' &&
      !sensitive(JSON.stringify(note)) &&
      (scope === undefined || (typeof this.permits === 'function' && this.permits(note, scope)))
    );
  }
  visible(
    botId: string,
    note: KnowledgeNote,
    all: readonly KnowledgeNote[] = this.notes(),
    scope?: NoteReader,
  ): NoteView {
    const own = botId === note.botId;
    return {
      ...(Object.fromEntries(fields.map((k) => [k, note[k]])) as NoteContent),
      id: note.id,
      revision: note.revision,
      scope: note.scope,
      observed: note.observed,
      editable: own,
      sources: own ? note.sources : [],
      links: note.links.filter((link) =>
        all.some((n) => n.id === link.id && this.eligible(botId, n, scope)),
      ),
      citation: `knowledge:${note.id}@${note.revision}`,
    };
  }
  search(
    botId: string,
    query = '',
    input2: { limit?: number; scope?: NoteReader } = {},
  ): NoteView[] {
    return knowledgeSearch(this, botId, query, input2);
  }
  recent(botId: string, input2: { limit?: number; scope?: NoteReader } = {}): NoteView[] {
    return knowledgeSearch(this, botId, '', input2);
  }
  read(botId: string, id: string, scope?: NoteReader): NoteView {
    const n = this.records().find((n) => n.id === id && this.eligible(botId, n, scope));
    if (!n) throw new Error('Knowledge not found in this bot scope.');
    return this.visible(botId, n, undefined, scope);
  }
  owner(botId: string, id: string): KnowledgeNote {
    const n = this.records().find((n) => n.id === id && n.botId === botId);
    if (!n) throw new Error('Knowledge not found in this bot scope.');
    return n;
  }
  save(
    botId: string,
    input: SaveInput,
    sources: NoteSource[] = [],
    reservedId: string | null = null,
    legacyKey?: string,
    dreamReceipt?: DreamReceipt,
    {
      account,
      tainted = false,
      taintConfidentiality = 'private',
    }: { account?: string; tainted?: boolean; taintConfidentiality?: Confidentiality } = {},
  ): NoteView {
    const n = this.prepare(botId, input, sources, reservedId, legacyKey, dreamReceipt, { account });
    if (n.replayed) {
      setStandingTaint(this.db, 'note', n.replayed.id, tainted, undefined, taintConfidentiality);
      return n.replayed;
    }
    if (tainted) setStandingTaint(this.db, 'note', n.id, true, undefined, taintConfidentiality);
    this.publish(n);
    const view = this.visible(botId, n);
    if (!tainted) setStandingTaint(this.db, 'note', view.id, false);
    return view;
  }
  prepare(
    botId: string,
    input: SaveInput,
    sources: NoteSource[] = [],
    reservedId: string | null = null,
    legacyKey?: string,
    dreamReceipt?: DreamReceipt,
    input6: { account?: string } = {},
  ): PreparedNote {
    return knowledgePrepare(
      this,
      botId,
      input,
      sources,
      reservedId,
      legacyKey,
      dreamReceipt,
      input6,
    );
  }
  retirement(
    botId: string,
    input: { id: string; expectedRevision: number; replacement?: string },
    dreamReceipt?: DreamReceipt,
  ): KnowledgeNote {
    return knowledgeRetirement(this, botId, input, dreamReceipt);
  }
  retire(
    botId: string,
    input1: { id: string; expectedRevision: number; replacement?: string },
  ): { id: string; revision: number; status: KnowledgeStatus } {
    return knowledgeRetire(this, botId, input1);
  }
  shareRequest(
    chatId: string,
    id: string,
    expectedRevision: number,
    requestKey: string,
    deadline: number,
  ): { id: string } {
    const chat = this.store.chat(chatId);
    const n = this.owner(chat.botId, id);
    if (!this.eligible(chat.botId, n) || n.revision !== expectedRevision)
      throw new Error('Inspect the current eligible note before sharing.');
    const effect: ShareEffect = { action: 'memory', resource: 'knowledge_share' };
    const principals = [...chat.lineage, chat.botId];
    if (this.policy.decide(effect, principals).decision === 'deny')
      throw new Error('Sharing blocked by policy.');
    return this.policy.request({
      chatId,
      requestKey,
      deadline,
      payload: {
        kind: 'knowledge',
        id,
        expectedRevision,
        scope: 'workspace-shared',
        content: Object.fromEntries(fields.map((k) => [k, n[k]])),
        sourceIdentities: n.sources,
        digest: hash(this.encode(n)),
        effect,
        principals,
      },
    });
  }
  applyShare(
    payload: { kind: string },
    receipt: ReviewReceipt,
  ): { id: string; revision: number; scope: string; applied: boolean };
  applyShare(payload: SharePayload, receipt: ReviewReceipt) {
    const botId = payload.principals.at(-1) as string;
    const n = this.owner(botId, payload.id);
    if (
      this.policy.decide(payload.effect, payload.principals).decision === 'deny' ||
      !knowledgeSharing.share.requires.includes(n.status) ||
      n.revision !== payload.expectedRevision ||
      hash(this.encode(n)) !== payload.digest
    )
      throw new Error('Sharing review changed or is no longer authorized.');
    n.history.push(this.encode({ ...n, history: [] }));
    n.reviewReceipt = receipt;
    n.scope = knowledgeSharing.share.to;
    n.revision++;
    this.publish(n);
    this.store.log(null, 'knowledge', `Shared exact knowledge revision ${n.id}@${n.revision}.`);
    return { id: n.id, revision: n.revision, scope: 'shared', applied: true };
  }
  recoverReviews() {
    for (const n of this.records().filter((n) => n.scope === 'shared' && n.reviewReceipt)) {
      const receipt = n.reviewReceipt!;
      const card = this.policy.card(receipt.id);
      const prior = n.history.length ? this.decode(n.history.at(-1)) : null;
      if (prior) prior.history = n.history.slice(0, -1);
      if (
        !card ||
        card.fingerprint !== receipt.fingerprint ||
        card.revision !== receipt.revision ||
        card.payload.kind !== 'knowledge' ||
        card.payload.id !== n.id ||
        card.payload.expectedRevision! + 1 !== n.revision ||
        !prior ||
        hash(this.encode(prior)) !== card.payload.digest
      )
        throw new Error(
          'Canonical sharing receipt does not match its original exact review. Inspect recovery before serving knowledge.',
        );
      if (!this.policy.outcome(card.id)) {
        recordRecoveredCard(this.db, card.id);
        this.db.prepare('INSERT INTO policy_outcomes VALUES (?,?)').run(
          card.id,
          JSON.stringify({
            id: n.id,
            revision: n.revision,
            scope: 'shared',
            applied: true,
            recovered: true,
          }),
        );
      }
    }
  }
  assertMayChange(botId: string, id: string, account?: string): void {
    const note = this.records().find((n) => n.id === id && n.botId === botId);
    if (
      note &&
      account !== undefined &&
      typeof this.mayChange === 'function' &&
      !this.mayChange(note, account)
    )
      throw new Error(
        'This note was learnt in a chat the person asking can’t see, so it can’t be changed here.',
      );
  }
  remember(
    botId: string,
    key: string,
    value: string,
    sources: NoteSource[] = [],
    account?: string,
  ): NoteView {
    text(key, 120, 'key');
    text(value, 4000, 'memory');
    if (sensitive(`${key}\n${value}`))
      throw new Error('Recognizable credential material cannot be captured as knowledge.');
    let legacyKey = key;
    if (account !== undefined && typeof this.mayChange === 'function') {
      const original = this.records().find((n) => n.id === this.legacyId(botId, key));
      const owner = typeof this.owns === 'function' ? this.owns(account, botId) : true;
      if (!owner || (original && !this.mayChange(original, account)))
        legacyKey = personalKey(key, account);
    }
    const id = this.legacyId(botId, legacyKey);
    const old = this.records().find((n) => n.id === id);
    if (
      old &&
      account !== undefined &&
      typeof this.mayChange === 'function' &&
      !this.mayChange(old, account)
    )
      throw new Error(
        'This note was learnt in a chat the person asking can’t see, so it can’t be changed here.',
      );
    if (old && old.status !== 'active')
      throw new Error(
        'Forgotten legacy key cannot automatically be restored; save a new explicit note instead.',
      );
    if (old && old.body === value && JSON.stringify(old.sources) === JSON.stringify(sources))
      return this.visible(botId, old);
    return this.save(
      botId,
      { ...(old ? { id, expectedRevision: old.revision } : {}), note: { title: key, body: value } },
      sources,
      id,
      legacyKey,
    );
  }
  export(botId: string, scope?: NoteReader): { version: 1; notes: string[] } {
    this.store.bot(botId);
    return {
      version: 1,
      notes: this.records()
        .filter(
          (n) =>
            n.botId === botId &&
            (scope === undefined || (typeof this.permits === 'function' && this.permits(n, scope))),
        )
        .map((n) => this.encode(n)),
    };
  }
  restore(botId: string, bundle: unknown): { indexed: number } {
    object(bundle, ['version', 'notes']);
    if (bundle.version !== 1 || !Array.isArray(bundle.notes) || bundle.notes.length > 500)
      throw new Error('Invalid knowledge export.');
    const notes = bundle.notes.map((md) => this.decode(md));
    if (new Set(notes.map((n) => n.id)).size !== notes.length)
      throw new Error('Duplicate restore identities.');
    const existing = new Map(this.records().map((n) => [n.id, n]));
    const currentCount = [...existing.values()].filter((n) => n.botId === botId).length;
    const addedCount = notes.filter((n) => !existing.has(n.id)).length;
    if (addedCount && currentCount + addedCount > 500)
      throw new Error(
        'Knowledge limit: 500 records per bot, including existing notes and tombstones.',
      );
    for (const n of notes) {
      if (n.botId !== botId) throw new Error('Restore belongs to another bot.');
      const old = existing.get(n.id);
      if (old && this.encode(old) !== this.encode(n))
        throw new Error(
          'Restore cannot overwrite a current revision or tombstone. Restore to an empty matching workspace or forward-fix explicitly.',
        );
      if (!old && n.scope === 'shared')
        throw new Error('Restored notes must be private until freshly reviewed.');
    }
    for (const n of notes) this.publish(n);
    return this.rebuild();
  }
}
