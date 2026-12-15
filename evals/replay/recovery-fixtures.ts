import { setTimeout } from 'node:timers/promises';
import { visibleReply } from './goal-fixtures.ts';
import type { createRuntime } from '../../server/runtime/index.ts';
import type { JourneyContext } from './goal-fixtures.ts';

type Runtime = Awaited<ReturnType<typeof createRuntime>>;
type Context = Pick<JourneyContext, 'runtime' | 'chat' | 'requests'>;
type Options = NonNullable<Parameters<typeof createRuntime>[1]>;
export type RecoverySnapshot = {
  reply: string | null;
  calls: number;
  runs: {
    id: string;
    rootRunId: string;
    chatId: string;
    status: string;
    requestId: string;
    account: string;
  }[];
  pages: {
    id: string;
    version: number;
    removed: number | null;
    link: string;
    html: string | null;
  }[];
  published: { pageId: string; version: number | null }[];
  outcomes: {
    runId: string;
    outcome: string;
    reason: string;
    waitingOn: string | null;
    evidence: string | null;
  }[];
  recoveries: { sourceRunId: string; rootRunId: string; status: string; reason: string }[];
  labels: ReturnType<Runtime['store']['readLabels']>;
};
export type RecoveryObservation = {
  initial: RecoverySnapshot;
  after: RecoverySnapshot;
  quiet: RecoverySnapshot;
  mode: 'reuse' | 'removed';
};

async function snapshot({ runtime, chat, requests }: Context): Promise<RecoverySnapshot> {
  const db = runtime.store.db;
  const runs = db
    .prepare(
      'SELECT r.id,r.rootRunId,r.chatId,r.status,r.requestId,q.account FROM runs r JOIN run_requesters q ON q.rootRunId=r.rootRunId ORDER BY r.rowid',
    )
    .all() as RecoverySnapshot['runs'];
  const pages = await Promise.all(
    runtime.pages.list('owner', { botId: chat.botId }).map(async (page) => ({
      id: page.id,
      version: page.version,
      removed: page.removed,
      link: page.link,
      html:
        (await runtime.pages.readFile(page.id, page.version, 'index.html'))?.bytes.toString(
          'utf8',
        ) ?? null,
    })),
  );
  return {
    reply: visibleReply(runtime, runtime.store.latestRun(chat.id)!.id),
    calls: requests.length,
    runs,
    pages,
    published: runtime.pages
      .auditFor('owner')
      .filter((entry) => entry.event === 'publish')
      .map((entry) => ({ pageId: entry.pageId, version: entry.version })),
    outcomes: db
      .prepare('SELECT runId,outcome,reason,waitingOn,evidence FROM run_outcomes ORDER BY rowid')
      .all() as RecoverySnapshot['outcomes'],
    recoveries: db
      .prepare(
        'SELECT f.sourceRunId,f.rootRunId,f.status,m.reason FROM run_follow_through f JOIN run_follow_through_meta m ON m.sourceRunId=f.sourceRunId ORDER BY f.rowid',
      )
      .all() as RecoverySnapshot['recoveries'],
    labels: runtime.store.readLabels(runs[0]!.rootRunId),
  };
}

function injectInitialOutcomeStoreFault(db: Runtime['store']['db']) {
  const name = 'replay_recovery02_initial_outcome_outage';
  const read = () => db.prepare('SELECT rowid,sql FROM sqlite_temp_master WHERE name=?').get(name);
  if (read()) throw new Error('The recovery outcome-store fault name is already in use.');
  db.exec(`CREATE TEMP TRIGGER ${name} BEFORE INSERT ON main.run_outcomes
    BEGIN SELECT RAISE(ABORT, 'Injected initial outcome receipt-store outage'); END`);
  const installed = read();
  if (!installed) throw new Error('The recovery outcome-store fault was not installed.');
  let restored = false;
  return () => {
    const current = read();
    if (restored && !current) return;
    if (restored || !current || current.rowid !== installed.rowid || current.sql !== installed.sql)
      throw new Error('The recovery outcome-store fault changed outside its owner.');
    db.exec(`DROP TRIGGER temp.${name}`);
    if (read()) throw new Error('The recovery outcome-store fault was not removed.');
    restored = true;
  };
}

export function createRecoveryJourney(
  mode: 'reuse' | 'removed',
  onObserve?: () => void,
  initialOutcomeStoreFault = false,
) {
  let restoreOutcomeStore: (() => void) | undefined;
  const prepare = (db: Runtime['store']['db']) => {
    if (initialOutcomeStoreFault) {
      if (restoreOutcomeStore)
        throw new Error('The recovery outcome-store fault is already owned.');
      restoreOutcomeStore = injectInitialOutcomeStoreFault(db);
    }
  };
  const dispose = () => restoreOutcomeStore?.();
  let entered = false;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const beforeAdmission: Options['beforeAdmission'] = async ({ source }) => {
    if (source !== 'internal' || entered) return;
    entered = true;
    await held;
  };
  const observe = async (context: Context): Promise<RecoveryObservation> => {
    try {
      dispose();
      onObserve?.();
      for (let attempt = 0; !entered && attempt < 1_000; attempt++) await setTimeout(10);
      if (!entered)
        throw new Error(
          `No missing-outcome recovery reached admission: ${JSON.stringify({
            observed: await snapshot(context),
            requirements: context.runtime.store.db.prepare('SELECT * FROM run_done_when').all(),
          })}`,
        );
      const initial = await snapshot(context);
      if (
        initial.pages.length !== 1 ||
        !initial.recoveries.some((row) => row.reason === 'missing_outcome')
      )
        throw new Error(
          'Recovery must start from one real published page and a durable missing-outcome obligation.',
        );
      dispose();
      if (mode === 'removed') await context.runtime.pages.delete('owner', initial.pages[0]!.id);
      release();
      for (let attempt = 0; attempt < 12_000; attempt++) {
        const latest = context.runtime.store.latestRun(context.chat.id);
        if (
          latest &&
          latest.id !== initial.runs[0]!.id &&
          !context.runtime.store.run(context.chat.id) &&
          ['failed', 'cancelled', 'expired'].includes(latest.status)
        )
          throw new Error(
            `The recovery run failed: ${JSON.stringify({ observed: await snapshot(context), activity: context.runtime.store.activity() })}`,
          );
        if (
          latest &&
          latest.id !== initial.runs[0]!.id &&
          latest.status === 'completed' &&
          !context.runtime.store.run(context.chat.id) &&
          visibleReply(context.runtime, latest.id)
        )
          break;
        if (attempt === 11_999)
          throw new Error(
            'The actual missing-outcome continuation did not complete within two minutes.',
          );
        await setTimeout(10);
      }
      const after = await snapshot(context);
      await setTimeout(1_200);
      const quiet = await snapshot(context);
      return { initial, after, quiet, mode };
    } finally {
      release();
    }
  };
  return { prepare, dispose, beforeAdmission, observe, release };
}
