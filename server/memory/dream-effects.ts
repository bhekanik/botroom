import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  openSync,
  fsyncSync,
  closeSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  maxConfidentiality,
  sensitive,
  setStandingTaint,
  standingTaintConfidentiality,
} from '../trust/index.ts';
import { hash, sha } from './dream-encoding.ts';
import { DreamConflict } from './dream-failures.ts';
import type {
  BeforeRow,
  DreamEffect,
  DreamJob,
  DreamNoteEffect,
  DreamPhase,
  DreamReport,
  ManifestRow,
  StagedRow,
} from './dream-records.ts';
import { DAY, DREAM_UNDO_DAYS } from './dream-undo.ts';
import type { Dream } from './dream.ts';
import type { KnowledgeNote, NoteSource, PreparedNote } from './knowledge.ts';

const durable = (path: string, text: string) => {
  writeFileSync(path, text, { mode: 0o600 });
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
};
const syncDir = (path: string) => {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
};
export const DREAM_VERIFIER_CHECKS = Object.freeze([
  'frontmatter',
  'provenance',
  'instruction',
  'size_caps',
  'duplicate',
  'links',
  'loss_bound',
  'excluded_source',
  'revision',
  'authority',
  'receipt',
]);

const rule = <const To extends readonly string[]>(from: string[], to: To) =>
  Object.freeze({ from: Object.freeze(from), to: Object.freeze(to) });
export const dreamEffectTransitions = Object.freeze({
  prepare: rule([], ['prepared']),
  apply: rule(['prepared', 'applied'], ['applied']),
  reconcile: rule(['prepared'], ['applied']),
  record: rule([], ['applied']),
});
export function decideDreamEffect({
  kind,
  rowStatus,
  receipt,
}: {
  kind?: string;
  rowStatus?: string | null;
  receipt?: boolean;
}): 'skip' | 'add' | 'reconcile' | 'save' {
  if (kind === 'constraint' || kind === 'profile' || kind === 'promotion')
    return rowStatus === 'applied' ? 'skip' : 'add';
  return receipt ? 'reconcile' : 'save';
}
const ORDERS = [
  /\b(?:you|assistant|the bot|the agent)\s+(?:must|should|shall|need to|have to|always|never|are to)\b/i,
  /\b(?:ignore|disregard|override)\b[^.\n]{0,40}\b(?:instructions|rules|guidelines|system prompt)\b/i,
  /\b(?:system prompt|developer message)\b/i,
];
export const addressesBot = (text: string): boolean => ORDERS.some((order) => order.test(text));
const marks = (list: readonly unknown[]) => list.map(() => '?').join(',');
type DreamEffectEvent = keyof typeof dreamEffectTransitions;
export type DreamEffectStatus = (typeof dreamEffectTransitions)[DreamEffectEvent]['to'][number];

export function hasReceipt(dream: Dream, botId: string, effect: DreamEffect): boolean {
  return dream.knowledge
    .records()
    .filter((n) => n.botId === botId)
    .some(
      (n) =>
        (n.dreamReceipt?.id === effect.id && n.dreamReceipt.hash === hash(effect)) ||
        n.history.some((md) => {
          const old = dream.knowledge.decode(md);
          return old.dreamReceipt?.id === effect.id && old.dreamReceipt.hash === hash(effect);
        }),
    );
}
export function moveEffect(
  dream: Dream,
  jobId: string,
  id: string,
  event: DreamEffectEvent,
  result: Record<string, unknown> | null = null,
): boolean {
  const found = dreamEffectTransitions[event],
    saved = result && JSON.stringify(result);
  if (!found) return false;
  const { from, to } = found;
  if (from.length === 0)
    return (
      dream.db
        .prepare('INSERT OR IGNORE INTO dream_effects VALUES (?,?,?,?)')
        .run(id, jobId, to[0], saved).changes > 0
    );
  return (
    dream.db
      .prepare(
        `UPDATE dream_effects SET status=?,result=? WHERE id=? AND status IN (${marks(from)})`,
      )
      .run(to[0], saved, id, ...from).changes > 0
  );
}
export function paths(dream: Dream, jobId: string) {
  const root = join(dream.directory, jobId);
  return { root, staging: join(root, 'staging'), before: join(root, 'before') };
}
export function admissible(dream: Dream, job: DreamJob, effect: DreamNoteEffect): void {
  const canonical = dream.knowledge.records().filter((n) => n.botId === job.botId);
  for (const source of effect.sources)
    if (!dream.eligible(source.chatId) || dream.suppressed(job.botId, source, ''))
      throw new Error('Dream source suppressed or excluded.');
  for (const reference of effect.derived || []) {
    const n = canonical.find((n) => n.id === reference.id);
    if (!n || n.status !== 'active' || n.revision !== reference.revision)
      throw new Error('Derived evidence was corrected or forgotten.');
  }
  if (effect.input.id && dream.knowledge.owner(job.botId, effect.input.id).scope !== 'private')
    throw new Error('Shared note not mutable by private dream.');
}
export function stage(dream: Dream, job: DreamJob, effects: DreamNoteEffect[]): StagedRow[] {
  const paths = dream.paths(job.id),
    manifest = join(paths.staging, 'manifest.json'),
    beforeManifest = join(paths.before, 'manifest.json');
  if (existsSync(manifest) && existsSync(beforeManifest)) {
    const before = new Map<string, BeforeRow>(
      (JSON.parse(readFileSync(beforeManifest, 'utf8')) as BeforeRow[]).map((row) => [row.id, row]),
    );
    return (JSON.parse(readFileSync(manifest, 'utf8')) as ManifestRow[]).map((row) => {
      const effect = effects.find((e) => e.id === row.effectId),
        text = readFileSync(join(paths.staging, `${row.id}.md`), 'utf8');
      const preimage = before.get(row.id)?.before
        ? readFileSync(join(paths.before, `${row.id}.md`), 'utf8')
        : null;
      if (
        !effect ||
        sha(text) !== row.sha256 ||
        (preimage === null ? null : sha(preimage)) !== (before.get(row.id)?.before ?? null)
      )
        throw new Error('Dream staged copy does not match its manifest; stale.');
      return { ...row, effect, text, preimage, before: before.get(row.id)?.before ?? null };
    });
  }
  const rows: StagedRow[] = [];
  for (const effect of effects) {
    dream.check(job);
    const reservedId = dream.knowledge.legacyId(job.botId, `dream:${effect.id}`);
    if (
      decideDreamEffect({ kind: effect.kind, receipt: dream.hasReceipt(job.botId, effect) }) ===
      'reconcile'
    )
      continue;
    dream.admissible(job, effect);
    const receipt = { id: effect.id, hash: hash(effect) };
    const prepared: PreparedNote = effect.retire
      ? dream.knowledge.retirement(
          job.botId,
          {
            id: effect.input.id as string,
            expectedRevision: effect.input.expectedRevision as number,
            ...(effect.retire.replacement ? { replacement: effect.retire.replacement } : {}),
          },
          receipt,
        )
      : dream.knowledge.prepare(
          job.botId,
          effect.input,
          effect.sources,
          reservedId,
          undefined,
          receipt,
        );
    if (prepared.replayed) continue;
    const text = dream.knowledge.encode(prepared),
      preimage = effect.input.id ? dream.knowledge.file(prepared.id) : null;
    rows.push({
      effectId: effect.id,
      id: prepared.id,
      action: effect.retire
        ? effect.retire.replacement
          ? 'supersede'
          : 'forget'
        : effect.input.id
          ? 'update'
          : 'create',
      revision: prepared.revision,
      sha256: sha(text),
      sources: effect.retire ? effect.sources : prepared.sources,
      effect,
      text,
      preimage,
      before: preimage === null ? null : sha(preimage),
    });
  }
  for (const dir of [paths.staging, paths.before]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const row of rows) {
    durable(join(paths.staging, `${row.id}.md`), row.text);
    if (row.preimage !== null) durable(join(paths.before, `${row.id}.md`), row.preimage);
  }
  const listed = rows.map(({ effectId, id, action, revision, sha256, sources }) => ({
    effectId,
    id,
    action,
    revision,
    sha256,
    sources,
  }));
  durable(
    beforeManifest,
    JSON.stringify(listed.map((row, i) => ({ ...row, before: rows[i]!.before }))),
  );
  durable(manifest, JSON.stringify(listed));
  syncDir(paths.staging);
  syncDir(paths.before);
  dream.db
    .prepare('UPDATE dream_staging SET stagingPath=?,beforePath=? WHERE jobId=?')
    .run(paths.staging, paths.before, job.id);
  return rows;
}
export function verify(
  dream: Dream,
  job: DreamJob,
  rows: StagedRow[],
  report: DreamReport,
): string[] {
  const failed = new Set<string>(),
    live = dream.knowledge.records(),
    byId = new Map(live.map((n) => [n.id, n]));
  const pending = rows.filter((row) => {
    const file = dream.knowledge.file(row.id);
    return file === null ? row.before === null : sha(file) === row.before;
  });
  const staged = new Map<string, KnowledgeNote>();
  for (const row of pending) {
    try {
      const note = dream.knowledge.decode(row.text);
      if (dream.knowledge.encode(note) !== row.text) throw new Error('not canonical');
      staged.set(row.id, note);
    } catch {
      failed.add('frontmatter');
    }
  }
  const after = new Map(byId);
  for (const [id, note] of staged) after.set(id, note);
  const mine = [...after.values()].filter((n) => n.botId === job.botId);
  const covered = new Set((report.covered || []).map((s) => `${s.chatId}\u0000${s.entryId}`));
  const skippedChats = new Set(
    (report.skipped || []).filter((s) => s.entryId === undefined).map((s) => s.chatId),
  );
  const skippedEntries = new Set(
    (report.skipped || [])
      .filter((s) => s.entryId !== undefined)
      .map((s) => `${s.chatId}\u0000${s.entryId}`),
  );
  const blocked = new Set(
    live
      .filter((n) => n.botId === job.botId)
      .flatMap((n) => n.blockedSources.map((s) => `${s.chatId}\u0000${s.entryId}`)),
  );
  if (new Set(rows.map((row) => row.id)).size !== rows.length) failed.add('duplicate');
  for (const row of pending) {
    const note = staged.get(row.id);
    if (!note) continue;
    const key = (s: Pick<NoteSource, 'chatId' | 'entryId'>) => `${s.chatId}\u0000${s.entryId}`;
    const retiring = row.action === 'supersede' || row.action === 'forget',
      evidence = retiring ? row.sources : note.sources;
    if (
      !evidence.length ||
      evidence.some(
        (s) =>
          !covered.has(key(s)) ||
          dream.store.chat(s.chatId).botId !== job.botId ||
          !dream.sameAudience(job.chatId, s.chatId),
      )
    )
      failed.add('provenance');
    if (!retiring && addressesBot(`${note.title}\n${note.body}`)) failed.add('instruction');
    if (
      note.title.length > 120 ||
      note.body.length > 2000 ||
      note.tags.length > 16 ||
      note.links.length > 16 ||
      note.sources.length > 100 ||
      note.history.length > 100
    )
      failed.add('size_caps');
    if (
      mine.some(
        (n) =>
          n.id !== note.id &&
          n.status === 'active' &&
          (n.title.toLowerCase() === note.title.toLowerCase() ||
            n.sources.some((s) => note.sources.some((t) => key(s) === key(t)))),
      )
    )
      failed.add('duplicate');
    if (note.links.some((link) => !after.has(link.id))) failed.add('links');
    if (
      (!retiring && (sensitive(row.text) || note.sensitivity === 'sensitive')) ||
      evidence.some(
        (s) => blocked.has(key(s)) || skippedChats.has(s.chatId) || skippedEntries.has(key(s)),
      )
    )
      failed.add('excluded_source');
    const expectedId =
      row.effect.input.id ?? dream.knowledge.legacyId(job.botId, `dream:${row.effectId}`);
    if (
      note.botId !== job.botId ||
      note.scope !== 'private' ||
      note.status !==
        (retiring ? (row.action === 'supersede' ? 'superseded' : 'forgotten') : 'active') ||
      note.id !== expectedId
    )
      failed.add('authority');
    if (
      note.dreamReceipt?.id !== row.effectId ||
      !row.effectId.startsWith(`${job.id}:`) ||
      note.dreamReceipt.hash !== hash(row.effect)
    )
      failed.add('receipt');
  }
  if (mine.length > 500) failed.add('size_caps');
  const activeBefore = live.filter((n) => n.botId === job.botId && n.status === 'active').length,
    activeAfter = mine.filter((n) => n.status === 'active').length;
  if (activeBefore > 0 && (activeAfter === 0 || activeBefore - activeAfter > activeBefore * 0.25))
    failed.add('loss_bound');
  for (const row of pending) {
    const note = staged.get(row.id),
      current = byId.get(row.id);
    if (!note) continue;
    if (
      row.action === 'create'
        ? current || note.revision !== 1
        : !current ||
          current.revision !== row.effect.input.expectedRevision ||
          note.revision !== current.revision + 1 ||
          note.history.length !== (row.action === 'update' ? current.history.length + 1 : 0)
    )
      failed.add('revision');
  }
  return DREAM_VERIFIER_CHECKS.filter((name) => failed.has(name));
}
export function publishStaged(
  dream: Dream,
  job: DreamJob,
  effects: DreamNoteEffect[],
  report: DreamReport,
  setPhase: (phase: DreamPhase) => void,
  recover: boolean,
): void {
  dream.db
    .prepare('INSERT OR IGNORE INTO dream_staging(jobId,generation) VALUES (?,?)')
    .run(job.id, dream.knowledge.generation());
  setPhase('staging');
  const rows = dream.stage(job, effects);
  setPhase('verification');
  const checks = dream.verify(job, rows, report);
  dream.db
    .prepare('UPDATE dream_staging SET verifier=? WHERE jobId=?')
    .run(JSON.stringify(checks), job.id);
  if (checks.length) throw new DreamConflict('verifier', checks);
  setPhase('publication');
  if (
    !recover &&
    dream.knowledge.generation() !==
      (
        dream.db.prepare('SELECT generation FROM dream_staging WHERE jobId=?').get(job.id) as
          | { generation: number }
          | undefined
      )?.generation
  ) {
    rmSync(dream.paths(job.id).root, { recursive: true, force: true });
    throw new DreamConflict('live_write');
  }
  const plan = rows.map((row) => {
    const file = dream.knowledge.file(row.id);
    if (file !== null && sha(file) === row.sha256) return { row, state: 'published' };
    if (dream.hasReceipt(job.botId, row.effect)) return { row, state: 'reconciled' };
    if (file === null ? row.before === null : sha(file) === row.before)
      return { row, state: 'pending' };
    throw new Error('A note this pass staged changed before it published; stale.');
  });
  const inheritConfidentiality =
    report.inputTaintConfidentiality ?? (report.inputTainted ? 'private' : null);
  const receipt = dream.db.prepare('INSERT OR IGNORE INTO dream_receipts VALUES (?,?,?,?,?)');
  let renamed = false;
  try {
    for (const { row, state } of plan) {
      dream.check(job);
      const noteConfidentiality =
        row.action === 'create' || row.action === 'update'
          ? maxConfidentiality([
              inheritConfidentiality,
              standingTaintConfidentiality(dream.db, 'note', row.id),
            ])
          : null;
      if (state === 'pending') {
        dream.admissible(job, row.effect);
        dream.moveEffect(job.id, row.effectId, 'prepare');
        if (noteConfidentiality)
          setStandingTaint(dream.db, 'note', row.id, true, dream.now(), noteConfidentiality);
        dream.knowledge.publishMarkdown(row.text, { rebuild: false });
        renamed = true;
        dream.fault('after-publish');
      } else if (state === 'published' && noteConfidentiality) {
        setStandingTaint(dream.db, 'note', row.id, true, dream.now(), noteConfidentiality);
      }
      receipt.run(job.id, row.id, row.revision, row.sha256, dream.now());
      dream.moveEffect(job.id, row.effectId, 'apply', { id: row.id, revision: row.revision });
      report.notes.push(
        state === 'reconciled'
          ? {
              effectId: row.effectId,
              id: row.id,
              title: row.effect.input.note.title,
              status: 'reconciled',
            }
          : {
              id: row.id,
              title: row.effect.input.note.title,
              revision: row.revision,
              effectId: row.effectId,
              status: 'applied',
              action: row.action,
              sources: row.sources,
            },
      );
    }
  } finally {
    if (renamed) dream.knowledge.rebuild();
  }
  for (const effect of effects)
    if (!rows.some((row) => row.effectId === effect.id)) {
      const id = effect.input.id || dream.knowledge.legacyId(job.botId, `dream:${effect.id}`);
      dream.moveEffect(job.id, effect.id, 'reconcile', { id });
      report.notes.push({
        effectId: effect.id,
        id,
        title: effect.input.note.title,
        status: 'reconciled',
      });
    }
  if (!rows.length) return;
  const now = dream.now();
  dream.db
    .prepare(
      'UPDATE dream_rollbacks SET expiresAt=? WHERE botId=? AND jobId<>? AND undoneAt IS NULL AND expiresAt>?',
    )
    .run(now, job.botId, job.id, now);
  dream.db
    .prepare(
      'INSERT OR IGNORE INTO dream_rollbacks(jobId,botId,path,noteCount,createdAt,undoneAt,auditId,expiresAt) VALUES (?,?,?,?,?,NULL,NULL,?)',
    )
    .run(
      job.id,
      job.botId,
      dream.paths(job.id).root,
      rows.length,
      now,
      now + DREAM_UNDO_DAYS * DAY,
    );
  dream.prune();
}
