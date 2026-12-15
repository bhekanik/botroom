import { isDeepStrictEqual } from 'node:util';
import { WORKSPACE_OWNER } from '../access/index.ts';
import type { PreferenceAuditRow, PreferenceChange, Store } from '../store/index.ts';

export type SettingRequester = { account: string; botId: string };
type Actor = 'bot' | 'undo';
type Audited = Pick<PreferenceChange<unknown>, 'auditId'>;
type ModelValue = { provider: string; model: string } | null;
type AuditOptions = { expectedRevision?: number; actor: Actor };

export type BotSettingsDeps = {
  store: Pick<Store, 'db' | 'changePreference' | 'settings' | 'setTimezone'>;
  viewSettings: {
    view(account: string): { nerdView: boolean };
    set(account: string, input: { nerdView: unknown }): unknown;
  };
  voice: {
    settings(account: string): Record<string, unknown>;
    configure(account: string, input: Record<string, unknown>): unknown;
  } | null;
  aboutYou: {
    enabled(account: string): boolean;
    setEnabled(account: string, input: { enabled: unknown }): unknown;
  };
  pages: {
    expiryDays(account: string): number;
    setExpiryDays(account: string, days: number): unknown;
  };
  modelSettings: {
    job(job: string): unknown;
    set(job: string, value: never, options: AuditOptions): Audited;
  };
  backgroundModels: {
    own(account: string, job: string): ModelValue | undefined;
    set(account: string, job: string, value: never, options: AuditOptions): Audited;
    change(account: string, job: string, value: never, options: AuditOptions): Audited;
  };
  modelFallback: {
    chain(account: string): { provider: string; model: string }[];
    set(account: string, models: unknown, options: AuditOptions): Audited;
    sameModel(account: string): boolean;
    setSameModel(account: string, value: unknown, options: AuditOptions): Audited;
  };
  doctor: {
    enabled(): boolean;
    set(account: string, enabled: unknown, options: AuditOptions): Audited;
  } | null;
  doctorNightly: {
    time(): string;
    setTime(account: string, time: unknown, options: AuditOptions): Audited;
  } | null;
  botNotifications: {
    muted(account: string, botId: string): boolean;
    update(account: string, botId: string, muted: boolean): unknown;
  };
  publish: (key: string, account: string | null) => void;
};

type Entry = {
  title: string;
  scope: 'you' | 'workspace' | 'this bot';
  values: string;
  ownerOnly?: true;
  available?: () => boolean;
  key(r: SettingRequester): string;
  read(r: SettingRequester): unknown;
  write(r: SettingRequester, value: unknown, options: AuditOptions): Audited;
};

const VOICE_FIELDS = [
  'sttProvider',
  'ttsEngine',
  'callEngine',
  'voice',
  'speed',
  'autoRead',
  'sttFallback',
  'ttsFallback',
  'callFallback',
  'language',
];

function revisionOf(store: BotSettingsDeps['store'], key: string): number {
  return (
    (
      store.db
        .prepare('SELECT MAX(id) AS revision FROM preference_audit WHERE setting=?')
        .get(key) as { revision: number | null }
    ).revision ?? 0
  );
}

function audited(store: BotSettingsDeps['store'], auditId: number) {
  const row = store.db.prepare('SELECT * FROM preference_audit WHERE id=?').get(auditId) as
    | PreferenceAuditRow
    | undefined;
  if (!row) throw new Error('The change was saved without an audit record.');
  return {
    setting: row.setting,
    before: JSON.parse(row.beforeValue) as unknown,
    after: JSON.parse(row.afterValue) as unknown,
    revision: row.id,
    auditId: row.id,
  };
}

function registry(deps: BotSettingsDeps): Record<string, Entry> {
  const { store } = deps;
  const wrapped =
    (
      key: (r: SettingRequester) => string,
      read: Entry['read'],
      set: (r: SettingRequester, value: unknown) => unknown,
    ) =>
    (r: SettingRequester, value: unknown, options: AuditOptions) =>
      store.changePreference(
        key(r),
        value,
        () => read(r),
        (next) => set(r, next),
        options,
      );
  const doctor = () => {
    if (!deps.doctor) throw new Error('Doctor is not running on this server.');
    return deps.doctor;
  };
  const voice = () => {
    if (!deps.voice) throw new Error('Voice is not set up on this server.');
    return deps.voice;
  };
  const viewKey = (r: SettingRequester) => `view:${r.account}`;
  const voiceKey = (r: SettingRequester) => `voice:${r.account}`;
  const aboutKey = (r: SettingRequester) => `about_you:${r.account}`;
  const pageKey = (r: SettingRequester) => `page_expiry:${r.account}`;
  const notifyKey = (r: SettingRequester) => `bot_notifications:${r.botId}:${r.account}`;
  const voiceNow = (r: SettingRequester) =>
    Object.fromEntries(
      VOICE_FIELDS.map((field) => [field, voice().settings(r.account)[field] ?? null]),
    );
  const modelJob = (job: string, title: string): Entry => ({
    title,
    scope: 'workspace',
    ownerOnly: true,
    values: '{provider, model} from list_models subscription models, or null to clear',
    key: () => `models:${job}`,
    read: () => deps.modelSettings.job(job),
    write: (_r, value, options) => deps.modelSettings.set(job, value as never, options),
  });
  const backgroundJob = (job: string, title: string): Entry => ({
    title,
    scope: 'you',
    values: '{provider, model} from list_models, or null to follow the workspace default',
    key: (r) => `background_models:${job}:${r.account}`,
    read: (r) => {
      const value = deps.backgroundModels.own(r.account, job);
      return value === undefined ? { inherited: true } : value;
    },
    write: (r, value, options) =>
      options.actor === 'undo'
        ? deps.backgroundModels.change(r.account, job, value as never, options)
        : deps.backgroundModels.set(r.account, job, value as never, options),
  });
  return {
    timezone: {
      title: 'Workspace timezone',
      scope: 'workspace',
      ownerOnly: true,
      values: 'an IANA timezone such as Europe/London',
      key: () => 'timezone',
      read: () => store.settings().timezone ?? null,
      write: (_r, value, options) => store.setTimezone(value, options) as Audited,
    },
    technical_details: {
      title: 'Show technical details',
      scope: 'you',
      values: 'true or false',
      key: viewKey,
      read: (r) => deps.viewSettings.view(r.account).nerdView,
      write: wrapped(
        viewKey,
        (r) => deps.viewSettings.view(r.account).nerdView,
        (r, value) => deps.viewSettings.set(r.account, { nerdView: value }),
      ),
    },
    voice: {
      title: 'Voice',
      scope: 'you',
      values: `an object with some of ${VOICE_FIELDS.join(', ')}; app_status shows the current values`,
      available: () => !!deps.voice,
      key: voiceKey,
      read: voiceNow,
      write: wrapped(voiceKey, voiceNow, (r, value) => {
        if (!value || typeof value !== 'object' || Array.isArray(value))
          throw new Error(`Send an object with some of ${VOICE_FIELDS.join(', ')}.`);
        return voice().configure(r.account, value as Record<string, unknown>);
      }),
    },
    about_you: {
      title: 'Bots use About you',
      scope: 'you',
      values: 'true or false',
      key: aboutKey,
      read: (r) => deps.aboutYou.enabled(r.account),
      write: wrapped(
        aboutKey,
        (r) => deps.aboutYou.enabled(r.account),
        (r, value) => deps.aboutYou.setEnabled(r.account, { enabled: value }),
      ),
    },
    page_expiry: {
      title: 'Published pages expire after',
      scope: 'you',
      values: '7, 30 or 90 (days)',
      key: pageKey,
      read: (r) => deps.pages.expiryDays(r.account),
      write: wrapped(
        pageKey,
        (r) => deps.pages.expiryDays(r.account),
        (r, value) => {
          if (typeof value !== 'number') throw new Error('Choose 7, 30 or 90 days.');
          return deps.pages.setExpiryDays(r.account, value);
        },
      ),
    },
    bot_notifications: {
      title: 'Notifications from this bot',
      scope: 'this bot',
      values: 'true to notify, false to mute',
      key: notifyKey,
      read: (r) => !deps.botNotifications.muted(r.account, r.botId),
      write: wrapped(
        notifyKey,
        (r) => !deps.botNotifications.muted(r.account, r.botId),
        (r, value) => {
          if (typeof value !== 'boolean') throw new Error('Choose true or false.');
          return deps.botNotifications.update(r.account, r.botId, !value);
        },
      ),
    },
    new_bot_model: modelJob('new_bot', 'Model for new bots'),
    workspace_dream_model: modelJob('dream', 'Workspace dreaming model'),
    model_picker: {
      ...modelJob('picker', 'Models shown in the model picker'),
      values: '{show: [model ids], hide: [model ids]}',
    },
    model_ranking: {
      ...modelJob('ranking', 'How models are ranked'),
      values: '"measured" or "curated"',
    },
    dream_model: backgroundJob('dream', 'Your dreaming model'),
    request_preparation_model: backgroundJob('understanding', 'Your request preparation model'),
    fallback_models: {
      title: 'If a model fails, try these',
      scope: 'you',
      values: 'a list of up to 4 {provider, model} from list_models, strongest first',
      key: (r) => `model_fallback:${r.account}`,
      read: (r) => deps.modelFallback.chain(r.account),
      write: (r, value, options) => deps.modelFallback.set(r.account, value, options),
    },
    same_model_first: {
      title: 'Try the same model through your other providers first',
      scope: 'you',
      values: 'true or false',
      key: (r) => `model_routes:${r.account}`,
      read: (r) => deps.modelFallback.sameModel(r.account),
      write: (r, value, options) => deps.modelFallback.setSameModel(r.account, value, options),
    },
    doctor: {
      title: 'Doctor checks failed work',
      scope: 'workspace',
      ownerOnly: true,
      values: 'true or false',
      available: () => !!deps.doctor,
      key: () => 'doctor',
      read: () => doctor().enabled(),
      write: (r, value, options) => doctor().set(r.account, value, options),
    },
    doctor_time: {
      title: 'Doctor’s nightly check time',
      scope: 'workspace',
      ownerOnly: true,
      values: 'a time as HH:MM in the workspace timezone',
      available: () => !!deps.doctorNightly,
      key: () => 'doctor_nightly',
      read: () => deps.doctorNightly!.time(),
      write: (r, value, options) => deps.doctorNightly!.setTime(r.account, value, options),
    },
  };
}

export const ORDINARY_SETTINGS = Object.freeze(Object.keys(registry({} as BotSettingsDeps)));

export function createBotSettings(deps: BotSettingsDeps) {
  const entries = registry(deps);
  const entryOf = (setting: string) => {
    const entry = Object.hasOwn(entries, setting) ? entries[setting]! : null;
    if (!entry || (entry.available && !entry.available()))
      throw new Error(
        `Unknown setting ${setting}. Read app_status changeableSettings for the list.`,
      );
    return entry;
  };
  const allowed = (entry: Entry, r: SettingRequester) =>
    !entry.ownerOnly || r.account === WORKSPACE_OWNER;
  const changed = (entry: Entry, r: SettingRequester, setting: string) =>
    deps.publish(setting, entry.scope === 'workspace' ? null : r.account);
  return {
    list(r: SettingRequester) {
      return Object.entries(entries)
        .filter(([, entry]) => (!entry.available || entry.available()) && allowed(entry, r))
        .map(([setting, entry]) => ({
          setting,
          title: entry.title,
          scope: entry.scope,
          value: entry.read(r),
          values: entry.values,
        }));
    },
    keys(r: SettingRequester): string[] {
      return Object.values(entries)
        .filter((entry) => (!entry.available || entry.available()) && allowed(entry, r))
        .map((entry) => entry.key(r));
    },
    change(setting: string, value: unknown, r: SettingRequester) {
      const entry = entryOf(setting);
      if (!allowed(entry, r))
        throw new Error(`Only the workspace owner can change ${entry.title.toLowerCase()}.`);
      if (isDeepStrictEqual(entry.read(r), value))
        throw new Error(`${entry.title} is already set to that. Nothing changed.`);
      const { auditId } = entry.write(r, value, {
        expectedRevision: revisionOf(deps.store, entry.key(r)),
        actor: 'bot',
      });
      changed(entry, r, setting);
      return { ...audited(deps.store, auditId), title: entry.title };
    },
    owns(key: string, r: SettingRequester) {
      return Object.values(entries).some((entry) => entry.key(r) === key);
    },
    undo(row: PreferenceAuditRow, r: SettingRequester) {
      const found = Object.entries(entries).find(([, entry]) => entry.key(r) === row.setting);
      if (!found) throw new Error('That setting change was not found.');
      const [setting, entry] = found;
      if (!allowed(entry, r)) throw new Error('Only the workspace owner can undo this change.');
      if (revisionOf(deps.store, row.setting) !== row.id)
        throw new Error('A newer edit exists; undo cannot overwrite it.');
      if (!isDeepStrictEqual(entry.read(r), JSON.parse(row.afterValue)))
        throw new Error(`${entry.title} changed again since; undo cannot overwrite it.`);
      const { auditId } = entry.write(r, JSON.parse(row.beforeValue), {
        expectedRevision: row.id,
        actor: 'undo',
      });
      changed(entry, r, setting);
      return audited(deps.store, auditId);
    },
  };
}

export type BotSettings = ReturnType<typeof createBotSettings>;
