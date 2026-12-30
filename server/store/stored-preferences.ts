import { required } from '../access/index.ts';

import type { PreferenceAuditRow, PreferenceChangeOptions } from './rows.ts';

import type { Store } from './store.ts';

import { WORKSPACE_PREFERENCES } from './store-limits.ts';

export function storePreferenceHistory(
  store: Pick<Store, 'db'>,
  botId: string,
  chatId = '',
  extra: string[] = [],
): PreferenceAuditRow[] {
  const has = (table: string) =>
    !!store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
  const ids = has('schedules')
    ? (
        store.db.prepare('SELECT id FROM schedules WHERE botId=?').all(botId) as { id: string }[]
      ).map((row) => row.id)
    : [];
  const trashed = has('schedule_trash')
    ? (
        store.db.prepare('SELECT id FROM schedule_trash WHERE botId=?').all(botId) as {
          id: string;
        }[]
      ).map((row) => row.id)
    : [];
  const schedules = [
    ...ids.map((id) => `schedule_prompt:${id}`),
    ...[...ids, ...trashed].map((id) => `schedule:${id}`),
  ];
  const keys = [
    ...WORKSPACE_PREFERENCES,
    `responsibility:${botId}`,
    `model:${botId}`,
    `chat_model:${chatId}`,
    `chat_thinking:${chatId}`,
    `face:${botId}`,
    `name:${botId}`,
    `heartbeat:${botId}`,
    ...schedules,
    ...extra,
  ];
  return store.db
    .prepare(
      `SELECT * FROM preference_audit WHERE setting IN (${keys.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 60`,
    )
    .all(...keys) as PreferenceAuditRow[];
}

export function storeWorkspacePreferenceHistory(store: Pick<Store, 'db'>): PreferenceAuditRow[] {
  return store.db
    .prepare(
      `SELECT * FROM preference_audit WHERE setting IN (${WORKSPACE_PREFERENCES.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 60`,
    )
    .all(...WORKSPACE_PREFERENCES) as PreferenceAuditRow[];
}

export function storeSetTimezone(
  store: Pick<Store, 'changePreference' | 'settings' | 'db' | 'log'>,
  value: unknown,
  options: PreferenceChangeOptions = {},
) {
  const timezone = required(value, 'Workspace timezone', 100);
  if (timezone !== 'UTC' && !/^[A-Za-z_]+\/[A-Za-z0-9_+/-]+$/.test(timezone))
    throw new Error('Choose an IANA timezone such as Europe/London.');
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone }).format();
  } catch {
    throw new Error('Choose a valid IANA timezone such as Europe/London.');
  }
  const audit = store.changePreference(
    'timezone',
    timezone,
    () => store.settings().timezone,
    (next: string) =>
      store.db
        .prepare(
          'INSERT INTO workspace_settings(id,timezone) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET timezone=excluded.timezone',
        )
        .run(next),
    options,
  );
  store.log(
    null,
    'settings',
    `Workspace timezone set to ${timezone}. Existing schedules and proposals are unchanged.`,
  );
  return { ...store.settings(), ...audit };
}
