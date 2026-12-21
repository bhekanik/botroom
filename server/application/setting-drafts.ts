import { WORKSPACE_OWNER } from '../access/index.ts';
import { normalizeQuietWindows } from '../work/index.ts';

export const TRUST_SETTINGS = Object.freeze([
  'computer_access',
  'auto_review',
  'revoke_rule',
  'secret_bots',
  'remove_secret',
  'budget',
  'household_sharing',
  'apple_health',
  'quiet_hours',
  'open_settings',
] as const);
export type TrustSetting = (typeof TRUST_SETTINGS)[number];

const FITNESS_FOCUSES = ['general', 'endurance', 'strength', 'longevity'] as const;

const SETTINGS_SECTIONS: Record<string, { title: string; actionLabel: string }> = {
  about: { title: 'Update About you', actionLabel: 'Open About you' },
  models: { title: 'Connect a model provider', actionLabel: 'Open Models' },
  tools: { title: 'Configure Tools', actionLabel: 'Open Tools' },
  'app-connections': { title: 'Connect an app account', actionLabel: 'Open App connections' },
  voice: { title: 'Configure voice settings', actionLabel: 'Open Voice' },
  'web-search': { title: 'Configure web search', actionLabel: 'Open Web search' },
  'job-search': { title: 'Configure job search', actionLabel: 'Open Job search' },
  'home-assistant': { title: 'Connect Home Assistant', actionLabel: 'Open Home Assistant' },
  'apple-health': { title: 'Set up Apple Health', actionLabel: 'Open Apple Health' },
  whatsapp: { title: 'Connect WhatsApp', actionLabel: 'Open WhatsApp' },
  computers: { title: 'Pair or manage a computer', actionLabel: 'Open Computers' },
  usage: { title: 'Review usage and limits', actionLabel: 'Open Usage & limits' },
  secrets: { title: 'Manage saved secrets', actionLabel: 'Open Secrets' },
  safety: { title: 'Review safety settings', actionLabel: 'Open Safety' },
  skills: { title: 'Manage skills', actionLabel: 'Open Skills' },
  services: { title: 'Review connected services', actionLabel: 'Open Services' },
  advanced: { title: 'Open Advanced settings', actionLabel: 'Open Advanced' },
  doctor: { title: 'Open Doctor', actionLabel: 'Open Doctor' },
};

export type SettingDraft = {
  setting: TrustSetting;
  input: Record<string, unknown>;
  title: string;
};
type DraftWorker = {
  id: string;
  name: string;
  account: string;
  access?: string;
  revoked?: unknown;
};
type DraftRule = {
  id: string;
  rule: { action: string; decision: string; resource?: string; botId?: string; account?: string };
};
export type SettingDraftDeps = {
  workers(): DraftWorker[];
  rules(): DraftRule[];
  secret(account: string, name: string): { name: string; label?: string | null } | null;
  ownBots(account: string): { id: string; name: string }[];
};
type Requester = { account: string };

const ACCESS = ['off', 'ask', 'full'];

function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`Send the change as an object with ${keys.join(', ')}.`);
  const extra = Object.keys(value).filter((key) => !keys.includes(key));
  if (extra.length) throw new Error(`Unsupported fields: ${extra.join(', ')}.`);
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new Error(`${label} is 1 to ${max} characters.`);
  return value.trim();
}
function flag(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${label} is true or false.`);
  return value;
}
function ownerOnly(r: Requester, what: string) {
  if (r.account !== WORKSPACE_OWNER)
    throw new Error(`Only the workspace owner can change ${what}.`);
}

export function draftSetting(
  deps: SettingDraftDeps,
  setting: unknown,
  value: unknown,
  r: Requester,
): SettingDraft {
  if (typeof setting !== 'string' || !(TRUST_SETTINGS as readonly string[]).includes(setting))
    throw new Error(`Choose one of ${TRUST_SETTINGS.join(', ')}.`);
  if (setting === 'computer_access') {
    const v = object(value, ['computer', 'access']);
    const wanted = text(v.computer, 'Computer').toLowerCase();
    const worker = deps
      .workers()
      .find(
        (w) =>
          w.account === r.account &&
          !w.revoked &&
          (w.id === v.computer || w.name.trim().toLowerCase() === wanted),
      );
    if (!worker) throw new Error(`No computer named “${String(v.computer)}” is yours.`);
    if (typeof v.access !== 'string' || !ACCESS.includes(v.access))
      throw new Error('Access is off, ask or full.');
    if (worker.access === v.access)
      throw new Error(`${worker.name} already has ${v.access} access.`);
    return {
      setting,
      input: { workerId: worker.id, access: v.access },
      title: `Set ${worker.name}’s access to ${v.access}`,
    };
  }
  if (setting === 'auto_review') {
    ownerOnly(r, 'auto-review');
    const enabled = flag(object(value, ['enabled']).enabled, 'Enabled');
    return {
      setting,
      input: { enabled },
      title: enabled ? 'Turn auto-review on' : 'Turn auto-review off',
    };
  }
  if (setting === 'revoke_rule') {
    const id = text(object(value, ['ruleId']).ruleId, 'Rule ID');
    const row = deps.rules().find((rule) => rule.id === id);
    const mine = (rule: DraftRule['rule']) =>
      r.account === WORKSPACE_OWNER ||
      (rule.botId && deps.ownBots(r.account).some((bot) => bot.id === rule.botId));
    if (!row || !mine(row.rule)) throw new Error('No rule with that ID is yours to remove.');
    const what = [row.rule.decision, row.rule.action, row.rule.resource].filter(Boolean).join(' ');
    return { setting, input: { ruleId: id }, title: `Remove the rule “${what}”` };
  }
  if (setting === 'secret_bots' || setting === 'remove_secret') {
    const v = object(value, setting === 'secret_bots' ? ['name', 'bots', 'allBots'] : ['name']);
    const secret = deps.secret(r.account, text(v.name, 'Secret name', 48));
    if (!secret) throw new Error(`No saved secret is named ${String(v.name)}.`);
    const label = secret.label || secret.name;
    if (setting === 'remove_secret')
      return { setting, input: { name: secret.name }, title: `Delete the saved secret ${label}` };
    if (v.allBots === true)
      return {
        setting,
        input: { name: secret.name, allBots: true },
        title: `Let every bot use ${label}`,
      };
    if (!Array.isArray(v.bots) || !v.bots.length || v.bots.length > 64)
      throw new Error('Name 1 to 64 bots, or send allBots true.');
    const own = deps.ownBots(r.account);
    const bots = v.bots.map((name) => {
      const wanted = String(name).trim().toLowerCase();
      const bot = own.find((b) => b.id === name || b.name.trim().toLowerCase() === wanted);
      if (!bot) throw new Error(`You have no bot named “${String(name)}”.`);
      return bot;
    });
    return {
      setting,
      input: { name: secret.name, botIds: bots.map((bot) => bot.id) },
      title: `Let only ${bots.map((bot) => bot.name).join(', ')} use ${label}`,
    };
  }
  if (setting === 'budget') {
    const v = object(value, ['source', 'monthlyUsd']);
    const source = text(v.source, 'Budget source', 100);
    if (v.monthlyUsd !== null && (typeof v.monthlyUsd !== 'number' || !(v.monthlyUsd >= 0)))
      throw new Error('A monthly limit is a number of dollars, or null for no limit.');
    return {
      setting,
      input: { source, monthlyUsd: v.monthlyUsd },
      title:
        v.monthlyUsd === null
          ? `Remove the monthly limit for ${source}`
          : `Set the monthly limit for ${source} to $${v.monthlyUsd}`,
    };
  }
  if (setting === 'apple_health') {
    const v = object(value, ['enabled', 'fitnessFocus']);
    const enabled = flag(v.enabled, 'Enabled');
    const input: Record<string, unknown> = { enabled };
    if (v.fitnessFocus !== undefined) {
      if (
        typeof v.fitnessFocus !== 'string' ||
        !(FITNESS_FOCUSES as readonly string[]).includes(v.fitnessFocus)
      )
        throw new Error(`Fitness focus is one of ${FITNESS_FOCUSES.join(', ')}.`);
      input.fitnessFocus = v.fitnessFocus;
    }
    return {
      setting: 'apple_health',
      input,
      title: enabled ? 'Connect Apple Health' : 'Disconnect Apple Health',
    };
  }
  if (setting === 'quiet_hours') {
    const v = object(value, ['windows']);
    const windows = normalizeQuietWindows(v.windows);
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const summary = windows
      .map((w) => {
        const range =
          w.kind === 'daily'
            ? `${w.start}–${w.end}`
            : `${days[w.startDay]} ${w.start}–${days[w.endDay]} ${w.end}`;
        return w.label ? `${w.label} (${range})` : range;
      })
      .join(', ');
    return {
      setting: 'quiet_hours',
      input: { windows },
      title: windows.length
        ? `Replace quiet hours with ${summary}`.slice(0, 180)
        : 'Clear workspace quiet hours',
    };
  }
  if (setting === 'open_settings') {
    const v = object(value, ['section', 'title', 'actionLabel']);
    const section = text(v.section, 'Section', 60);
    const meta = Object.hasOwn(SETTINGS_SECTIONS, section) ? SETTINGS_SECTIONS[section]! : null;
    if (!meta)
      throw new Error(`Section must be one of ${Object.keys(SETTINGS_SECTIONS).join(', ')}.`);
    const title = v.title !== undefined ? text(v.title, 'Title', 120) : meta.title;
    const actionLabel =
      v.actionLabel !== undefined ? text(v.actionLabel, 'Action label', 60) : meta.actionLabel;
    return {
      setting: 'open_settings',
      input: { section, actionLabel },
      title,
    };
  }
  ownerOnly(r, 'household sharing');
  const v = object(value, ['service', 'enabled']);
  const service = text(v.service, 'Service', 100);
  const enabled = flag(v.enabled, 'Enabled');
  return {
    setting: 'household_sharing',
    input: { service, enabled },
    title: enabled
      ? `Share your ${service} key with the household`
      : `Stop sharing your ${service} key with the household`,
  };
}
