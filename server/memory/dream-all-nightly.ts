import { randomUUID } from 'node:crypto';

import type { Dream } from './dream.ts';

import type { DreamAll } from './dream-all.ts';

import type { PreviewedBot } from './dream-all-options.ts';

export const parse = (value: string | null | undefined): unknown =>
  value === null || value === undefined ? null : JSON.parse(value);

export const PREVIEW_MS = 300000;

export const MAX_CHATS = 20;

export function dreamAllPreview(
  dreamAll: Pick<DreamAll, 'bots' | 'chatFor' | 'dream' | 'store' | 'db' | 'now'>,
  time = '03:00',
  account?: string,
) {
  const bots: (PreviewedBot &
      Pick<ReturnType<Dream['preview']>, 'spec' | 'nextDue' | 'occurrences' | 'limits'>)[] = [],
    listed: { botId: string; chats: number; totalChats: number; eligible: boolean }[] = [];
  for (const bot of dreamAll.bots(account)) {
    const chat = dreamAll.chatFor(bot.id, account);
    if (!chat) {
      listed.push({ botId: bot.id, chats: 0, totalChats: 0, eligible: false });
      continue;
    }
    const preview = dreamAll.dream.preview(bot.id, time);
    const total = dreamAll.store.chats().filter((c) => c.botId === bot.id).length;
    bots.push({
      botId: bot.id,
      previewId: preview.id,
      spec: preview.spec,
      nextDue: preview.nextDue,
      occurrences: preview.occurrences,
      limits: preview.limits,
    });
    listed.push({
      botId: bot.id,
      chats: Math.min(MAX_CHATS, total),
      totalChats: total,
      eligible: true,
    });
  }
  if (!bots.length)
    throw new Error('Open a conversation with a bot before configuring nightly dreaming.');
  const id = randomUUID(),
    first = bots[0]!;
  dreamAll.db
    .prepare('INSERT INTO dream_all_previews VALUES (?,?,?,?)')
    .run(
      id,
      JSON.stringify(first.spec),
      JSON.stringify(bots.map((b) => ({ botId: b.botId, previewId: b.previewId }))),
      dreamAll.now() + PREVIEW_MS,
    );
  dreamAll.db.prepare('DELETE FROM dream_all_previews WHERE expires<=?').run(dreamAll.now());
  return {
    id,
    spec: first.spec,
    nextDue: first.nextDue,
    occurrences: first.occurrences,
    bots: listed,
    limits: first.limits,
  };
}

export function dreamAllConfigure(
  dreamAll: Pick<DreamAll, 'db' | 'bots' | 'dream' | 'nightly' | 'now'>,
  {
    previewId,
    confirmed,
    enabled,
  }: { previewId?: unknown; confirmed?: unknown; enabled?: unknown },
  account?: string,
) {
  if (enabled === false) {
    const off: string[] = [];
    dreamAll.db.exec('BEGIN IMMEDIATE');
    try {
      for (const bot of dreamAll.bots(account))
        if (dreamAll.dream.settings(bot.id).enabled) {
          dreamAll.dream.configure({ botId: bot.id, enabled: false });
          off.push(bot.id);
        }
      dreamAll.db.exec('COMMIT');
    } catch (error) {
      dreamAll.db.exec('ROLLBACK');
      throw error;
    }
    return { ...dreamAll.nightly(account), changed: off };
  }
  if (confirmed !== true || typeof previewId !== 'string')
    throw new Error('Preview and explicitly confirm this exact nightly configuration.');
  const row = dreamAll.db
    .prepare('SELECT * FROM dream_all_previews WHERE id=? AND expires>?')
    .get(previewId, dreamAll.now()) as { bots: string } | undefined;
  if (!row) throw new Error('Preview and explicitly confirm this exact nightly configuration.');
  const present = new Set(dreamAll.bots(account).map((b) => b.id)),
    applied: string[] = [],
    skipped: string[] = [];
  dreamAll.db.exec('BEGIN IMMEDIATE');
  try {
    for (const entry of parse(row.bots) as PreviewedBot[]) {
      if (!present.has(entry.botId)) {
        skipped.push(entry.botId);
        continue;
      }
      dreamAll.dream.configure({ botId: entry.botId, previewId: entry.previewId, confirmed: true });
      applied.push(entry.botId);
    }
    dreamAll.db.prepare('DELETE FROM dream_all_previews WHERE id=?').run(previewId);
    dreamAll.db.exec('COMMIT');
  } catch (error) {
    dreamAll.db.exec('ROLLBACK');
    throw error;
  }
  return { ...dreamAll.nightly(account), changed: applied, skipped };
}

export function dreamAllNightly(dreamAll: Pick<DreamAll, 'bots' | 'dream'>, account?: string) {
  const bots = dreamAll.bots(account),
    on = dreamAll.dream.settingsOf(bots.map((b) => b.id)).filter((s) => s.enabled && s.spec);
  const times = new Set(on.map((s) => `${s.spec!.time}|${s.spec!.timezone}`)),
    [only] = [...times];
  return {
    enabled: on.length,
    total: bots.length,
    time: times.size === 1 ? only!.split('|')[0] : null,
    timezone: times.size === 1 ? only!.split('|')[1] : null,
    mixed: times.size > 1,
  };
}
