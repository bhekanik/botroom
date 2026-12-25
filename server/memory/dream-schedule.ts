import { randomUUID } from 'node:crypto';
import { nextOccurrence } from '../work/index.ts';
import { parse } from './dream-encoding.ts';
import type { DreamSchedule, DreamSettings, StoredDreamSettings } from './dream-records.ts';
import type { Dream } from './dream.ts';

function settingsFrom(botId: string, r: StoredDreamSettings | undefined): DreamSettings {
  return r
    ? { ...r, enabled: !!r.enabled, spec: parse(r.spec) as DreamSchedule | null }
    : { botId, enabled: false, spec: null, nextDue: null };
}
export function settings(dream: Dream, botId: string): DreamSettings {
  return settingsFrom(
    botId,
    dream.db.prepare('SELECT * FROM dream_settings WHERE botId=?').get(botId) as
      | StoredDreamSettings
      | undefined,
  );
}
export function settingsOf(dream: Dream, botIds: string[]): DreamSettings[] {
  const rows = new Map(
    (
      dream.db
        .prepare('SELECT * FROM dream_settings WHERE botId IN (SELECT value FROM json_each(?))')
        .all(JSON.stringify(botIds)) as StoredDreamSettings[]
    ).map((row) => [row.botId, row]),
  );
  return botIds.map((botId) => settingsFrom(botId, rows.get(botId)));
}
export function preview(dream: Dream, botId: string, time = '03:00') {
  dream.store.bot(botId);
  const spec: DreamSchedule = { type: 'daily', time, timezone: dream.store.settings().timezone };
  const occurrences: number[] = [];
  let after = dream.now(),
    day = '';
  for (let i = 0; i < 3; i++) {
    const due = nextOccurrence(spec, after, day) as number;
    occurrences.push(due);
    day = new Intl.DateTimeFormat('en-CA', {
      timeZone: spec.timezone as string,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(due);
    after = due;
  }
  const due = occurrences[0],
    id = randomUUID();
  dream.db
    .prepare('INSERT INTO dream_previews VALUES (?,?,?,?)')
    .run(id, botId, JSON.stringify(spec), dream.now() + 300000);
  return {
    id,
    botId,
    spec,
    nextDue: due,
    occurrences,
    limits: 'Private only; one bounded pass per local day. No sharing or external work.',
  };
}
export function configure(
  dream: Dream,
  {
    botId,
    previewId,
    confirmed,
    enabled,
  }: { botId: string; previewId?: unknown; confirmed?: unknown; enabled?: unknown },
): DreamSettings {
  dream.store.bot(botId);
  if (enabled === false) {
    dream.db.prepare('UPDATE dream_settings SET enabled=0 WHERE botId=?').run(botId);
    return dream.settings(botId);
  }
  if (confirmed !== true || typeof previewId !== 'string')
    throw new Error('Preview and explicitly confirm this exact nightly configuration.');
  const p = dream.db
    .prepare('SELECT * FROM dream_previews WHERE id=? AND botId=? AND expires>?')
    .get(previewId, botId, dream.now()) as { spec: string } | undefined;
  if (
    confirmed !== true ||
    !p ||
    (parse(p.spec) as DreamSchedule).timezone !== dream.store.settings().timezone
  )
    throw new Error('Preview and explicitly confirm this exact nightly configuration.');
  const chat = dream.homeChat(botId);
  if (!chat) throw new Error('Open an owner conversation before configuring nightly dreaming.');
  dream.authorize({ botId, chatId: chat.id, authority: { kind: 'nightly' } });
  const due = nextOccurrence(parse(p.spec) as DreamSchedule, dream.now());
  dream.db
    .prepare(
      "INSERT INTO dream_settings VALUES (?,1,?,?,'') ON CONFLICT(botId) DO UPDATE SET enabled=1,spec=excluded.spec,nextDue=excluded.nextDue",
    )
    .run(botId, p.spec, due);
  dream.db.prepare('DELETE FROM dream_previews WHERE id=?').run(previewId);
  return dream.settings(botId);
}
export async function tick(dream: Dream): Promise<void> {
  if (dream.closed) return;
  try {
    dream.dispatchNightly();
    if (!((dream.lastPrune as number) > dream.now() - 3_600_000)) dream.prune();
  } catch (error) {
    console.error(`Nightly dreaming failed: ${(error as Error | undefined)?.message}`);
  }
}
export function dispatchNightly(dream: Dream): void {
  if (dream.rehearsal) return;
  const busy = () =>
    dream.db
      .prepare("SELECT 1 FROM dream_jobs WHERE status='running' AND deadline>? LIMIT 1")
      .get(dream.now()) !== undefined;
  for (const r of dream.db
    .prepare('SELECT * FROM dream_settings WHERE enabled=1 AND nextDue<=? ORDER BY nextDue, botId')
    .all(dream.now()) as (StoredDreamSettings & { nextDue: number })[]) {
    const spec = parse(r.spec) as DreamSchedule,
      day = new Intl.DateTimeFormat('en-CA', {
        timeZone: spec.timezone as string,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(r.nextDue);
    const chat = dream.homeChat(r.botId, { eligible: true });
    if (chat && dream.now() - r.nextDue <= 86400000) {
      if (busy()) return;
      try {
        dream.start({ chatId: chat.id, requestId: `nightly:${day}` }, { kind: 'nightly' });
      } catch {}
    }
    dream.db
      .prepare('UPDATE dream_settings SET nextDue=?,lastDay=? WHERE botId=?')
      .run(nextOccurrence(spec, dream.now(), day), day, r.botId);
  }
}
