import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../store/index.ts';
import type { Constraints } from './constraints.ts';
import type {
  DreamAuthority,
  DreamChatMetadata,
  DreamFinish,
  DreamJob,
  DreamOptions,
} from './dream-records.ts';
import type { Knowledge } from './knowledge.ts';
import type { PiEntry } from './pi-entry.ts';
import * as effects from './dream-effects.ts';
import * as forPerson from './dream-for-person.ts';
import * as jobs from './dream-jobs.ts';
import * as pass from './dream-pass.ts';
import * as proposal from './dream-proposal.ts';
import { createNoteReads } from './dream-promotion.ts';
import * as schedule from './dream-schedule.ts';
import * as undoing from './dream-undo.ts';

export { createDreamGenerator } from './dream-generator.ts';
export {
  DREAM_VERIFIER_CHECKS,
  decideDreamEffect,
  dreamEffectTransitions,
} from './dream-effects.ts';
export { DREAM_CONFLICT_DAYS, DREAM_UNDO_CHANGED, DREAM_UNDO_DAYS } from './dream-undo.ts';
export type { DreamEffectStatus } from './dream-effects.ts';
export type { DreamJobStatus } from './dream-jobs.ts';
export type {
  DreamAuthority,
  DreamChatMetadata,
  DreamConstraintEffect,
  DreamEffect,
  DreamFinish,
  DreamIntent,
  DreamJob,
  DreamNoteEffect,
  DreamOptions,
  DreamProfileEffect,
  DreamPromotionEffect,
  DreamReport,
  DreamRequest,
  DreamSettings,
  DreamWindowChat,
} from './dream-records.ts';

type Rest<Job> = Job extends (dream: Dream, ...rest: infer Parameters) => unknown
  ? Parameters
  : never;

export class Dream {
  declare directory: string;
  declare store: Store;
  declare db: DatabaseSync;
  declare knowledge: Knowledge;
  declare constraints: Pick<Constraints, 'addFromDream'> | null;
  declare profile: DreamOptions['profile'];
  declare accountOf: (botId: string) => string;
  declare entries: DreamOptions['entries'];
  declare generate: DreamOptions['generate'];
  declare authorize: (subject: {
    botId: string;
    chatId: string;
    authority: DreamAuthority;
  }) => void;
  declare now: () => number;
  declare timeoutMs: number;
  declare fault: (point: string) => void;
  declare active: Map<string, { controller: AbortController; promise: Promise<void> }>;
  declare closed: boolean;
  declare inflight: number;
  declare metadata: (chatId: string) => DreamChatMetadata | null;
  declare eligible: (chatId: string) => boolean;
  declare personWords: (entry: PiEntry) => boolean;
  declare finish: (work: DreamFinish) => Promise<void> | void;
  declare boundaries: DreamOptions['boundaries'];
  declare sameAudience: (chatId: string, otherChatId: string) => boolean;
  declare homeChat: (
    botId: string,
    options?: { eligible?: boolean },
  ) => { id: string } | null | undefined;
  declare guidance: (job: DreamJob) => unknown;
  declare timer: NodeJS.Timeout;
  declare lastPrune?: number;
  declare rehearsal: boolean;
  constructor(
    store: Store,
    knowledge: Knowledge,
    {
      entries,
      boundaries,
      generate,
      guidance = () => null,
      authorize = () => {},
      metadata = () => null,
      eligible = () => true,
      personWords = () => true,
      sameAudience = () => true,
      homeChat = null,
      constraints = null,
      profile = null,
      accountOf = () => 'owner',
      finish = async () => {},
      now = Date.now,
      timeoutMs = 45000,
      fault = () => {},
      directory = join(dirname(knowledge.directory), 'dream'),
      rehearsal = false,
    }: DreamOptions = {} as DreamOptions,
  ) {
    this.directory = directory;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.store = store;
    this.db = store.db;
    this.knowledge = knowledge;
    this.constraints = constraints;
    this.profile = profile;
    this.accountOf = accountOf;
    this.entries = entries;
    this.generate = generate;
    this.authorize = authorize;
    this.now = now;
    this.timeoutMs = timeoutMs;
    this.fault = fault;
    this.active = new Map();
    this.closed = false;
    this.inflight = 0;
    this.metadata = metadata;
    this.eligible = eligible;
    this.personWords = personWords;
    this.finish = finish;
    this.boundaries = boundaries;
    this.sameAudience = sameAudience;
    this.homeChat =
      homeChat ?? ((botId) => this.store.chats().find((c) => c.botId === botId && !c.parentId));
    this.guidance = guidance;
    this.rehearsal = rehearsal;
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS dream_jobs(id TEXT PRIMARY KEY,botId TEXT NOT NULL,chatId TEXT NOT NULL,requestId TEXT NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL,deadline INTEGER NOT NULL,authority TEXT NOT NULL,window TEXT,proposal TEXT,report TEXT NOT NULL,UNIQUE(botId,requestId));
      CREATE UNIQUE INDEX IF NOT EXISTS dream_one_active ON dream_jobs(botId) WHERE status='running';
      CREATE INDEX IF NOT EXISTS dream_jobs_bot_created ON dream_jobs(botId, created);
      CREATE TABLE IF NOT EXISTS dream_cursors(chatId TEXT PRIMARY KEY,cursor TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS dream_progress(botId TEXT PRIMARY KEY,lastChat TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS dream_requests(botId TEXT NOT NULL,requestId TEXT NOT NULL,chatId TEXT NOT NULL,jobId TEXT NOT NULL,PRIMARY KEY(botId,requestId));
      INSERT OR IGNORE INTO dream_requests SELECT botId,requestId,chatId,id FROM dream_jobs;
      CREATE TABLE IF NOT EXISTS dream_effects(id TEXT PRIMARY KEY,jobId TEXT NOT NULL,status TEXT NOT NULL,result TEXT);
      CREATE TABLE IF NOT EXISTS dream_settings(botId TEXT PRIMARY KEY,enabled INTEGER NOT NULL,spec TEXT,nextDue INTEGER,lastDay TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS dream_previews(id TEXT PRIMARY KEY,botId TEXT NOT NULL,spec TEXT NOT NULL,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS dream_metadata(jobId TEXT PRIMARY KEY,intent TEXT NOT NULL);
      -- What each pass published, one row per note with the hash of the file it wrote, so undo answers in one query (11-dream.md).
      CREATE TABLE IF NOT EXISTS dream_receipts(jobId TEXT NOT NULL,noteId TEXT NOT NULL,revision INTEGER NOT NULL,hash TEXT NOT NULL,publishedAt INTEGER NOT NULL,PRIMARY KEY(jobId,noteId));
      -- One row per pass that published, holding where its preimages are and whether it was undone.
      CREATE TABLE IF NOT EXISTS dream_rollbacks(jobId TEXT PRIMARY KEY,botId TEXT NOT NULL,path TEXT NOT NULL,noteCount INTEGER NOT NULL,createdAt INTEGER NOT NULL,undoneAt INTEGER,auditId INTEGER,expiresAt INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS dream_rollbacks_bot ON dream_rollbacks(botId,createdAt);`);
    createNoteReads(this);
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS dream_staging(jobId TEXT PRIMARY KEY,generation INTEGER NOT NULL,verifier TEXT,stagingPath TEXT,beforePath TEXT)',
    );
    if (!rehearsal) {
      for (const { id } of this.db
        .prepare("SELECT id FROM dream_jobs WHERE status='running'")
        .all() as { id: string }[])
        this.moveJob(id, { type: 'interrupt' });
      this.reconcile();
    }
    this.prune();
    this.timer = setInterval(() => {
      void this.tick();
    }, 2000);
    this.timer.unref();
  }

  moveJob(...args: Rest<typeof jobs.moveJob>) {
    return jobs.moveJob(this, ...args);
  }
  job(...args: Rest<typeof jobs.job>) {
    return jobs.job(this, ...args);
  }
  reconcile(...args: Rest<typeof jobs.reconcile>) {
    return jobs.reconcile(this, ...args);
  }
  resumeNext(...args: Rest<typeof jobs.resumeNext>) {
    return jobs.resumeNext(this, ...args);
  }
  launch(...args: Rest<typeof jobs.launch>) {
    return jobs.launch(this, ...args);
  }
  bounded<Result>(
    job: DreamJob,
    controller: AbortController,
    operation: () => Result | Promise<Result>,
  ) {
    return jobs.bounded(this, job, controller, operation);
  }
  list(...args: Rest<typeof jobs.list>) {
    return jobs.list(this, ...args);
  }
  runningFor(...args: Rest<typeof jobs.runningFor>) {
    return jobs.runningFor(this, ...args);
  }
  requested(...args: Rest<typeof jobs.requested>) {
    return jobs.requested(this, ...args);
  }
  check(...args: Rest<typeof jobs.check>) {
    return jobs.check(this, ...args);
  }
  start(...args: Rest<typeof jobs.start>) {
    return jobs.start(this, ...args);
  }
  wait(...args: Rest<typeof jobs.wait>) {
    return jobs.wait(this, ...args);
  }
  stop(...args: Rest<typeof jobs.stop>) {
    return jobs.stop(this, ...args);
  }
  stopChat(...args: Rest<typeof jobs.stopChat>) {
    return jobs.stopChat(this, ...args);
  }
  excludeSource(...args: Rest<typeof jobs.excludeSource>) {
    return jobs.excludeSource(this, ...args);
  }

  suppressed(...args: Rest<typeof proposal.suppressed>) {
    return proposal.suppressed(this, ...args);
  }
  validate(...args: Rest<typeof proposal.validate>) {
    return proposal.validate(this, ...args);
  }

  run(...args: Rest<typeof pass.run>) {
    return pass.run(this, ...args);
  }
  commitPlan(...args: Rest<typeof pass.commitPlan>) {
    return pass.commitPlan(this, ...args);
  }

  hasReceipt(...args: Rest<typeof effects.hasReceipt>) {
    return effects.hasReceipt(this, ...args);
  }
  moveEffect(...args: Rest<typeof effects.moveEffect>) {
    return effects.moveEffect(this, ...args);
  }
  apply(...args: Rest<typeof forPerson.applyForPerson>) {
    return forPerson.applyForPerson(this, ...args);
  }
  proposalSource(...args: Rest<typeof forPerson.proposalSource>) {
    return forPerson.proposalSource(this, ...args);
  }
  paths(...args: Rest<typeof effects.paths>) {
    return effects.paths(this, ...args);
  }
  admissible(...args: Rest<typeof effects.admissible>) {
    return effects.admissible(this, ...args);
  }
  stage(...args: Rest<typeof effects.stage>) {
    return effects.stage(this, ...args);
  }
  verify(...args: Rest<typeof effects.verify>) {
    return effects.verify(this, ...args);
  }
  publishStaged(...args: Rest<typeof effects.publishStaged>) {
    return effects.publishStaged(this, ...args);
  }

  latestRollback(...args: Rest<typeof undoing.latestRollback>) {
    return undoing.latestRollback(this, ...args);
  }
  prune(...args: Rest<typeof undoing.prune>) {
    return undoing.prune(this, ...args);
  }
  undo(...args: Rest<typeof undoing.undo>) {
    return undoing.undo(this, ...args);
  }

  settings(...args: Rest<typeof schedule.settings>) {
    return schedule.settings(this, ...args);
  }
  settingsOf(...args: Rest<typeof schedule.settingsOf>) {
    return schedule.settingsOf(this, ...args);
  }
  preview(...args: Rest<typeof schedule.preview>) {
    return schedule.preview(this, ...args);
  }
  configure(...args: Rest<typeof schedule.configure>) {
    return schedule.configure(this, ...args);
  }
  tick(...args: Rest<typeof schedule.tick>) {
    return schedule.tick(this, ...args);
  }
  dispatchNightly(...args: Rest<typeof schedule.dispatchNightly>) {
    return schedule.dispatchNightly(this, ...args);
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    this.closed = true;
    for (const [id, active] of this.active) {
      this.moveJob(id, { type: 'interrupt' });
      active.controller.abort();
    }
    await Promise.allSettled([...this.active.values()].map((a) => a.promise));
  }
}
