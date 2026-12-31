import {
  SpecSchema,
  describeSchedule,
  type Message,
  type PreferenceAudit,
  type SpecLike,
} from '@/data';
import { PREFERENCE_TOOLS } from '../../../contracts/display/transcript-input';
import { z } from '@/lib/zod-config';
import { isStoredObject, modelName } from './preference-words';

const ModelValue = z.object({
  model: z.string(),
  provider: z.string().optional().catch(undefined),
});

function canonical(value: string): string {
  try {
    return JSON.stringify(JSON.parse(value));
  } catch {
    return value;
  }
}

function isNoOpPreference(row: Pick<PreferenceAudit, 'beforeValue' | 'afterValue'>): boolean {
  return (
    row.beforeValue === row.afterValue || canonical(row.beforeValue) === canonical(row.afterValue)
  );
}

function visiblePreferenceRecords(audit: readonly PreferenceAudit[], limit = 8): PreferenceAudit[] {
  return audit.filter((row) => !isNoOpPreference(row)).slice(0, limit);
}

const BOT_CHANGEABLE_SETTINGS = new Set([
  'timezone',
  'view',
  'voice',
  'about_you',
  'page_expiry',
  'bot_notifications',
  'models',
  'background_models',
  'model_fallback',
  'model_routes',
  'doctor',
  'doctor_nightly',
]);

function preferenceScope(
  setting: string,
): { kind: 'workspace' | 'setting' } | { kind: 'chat' | 'bot'; id: string } {
  const at = setting.indexOf(':');
  const key = at < 0 ? setting : setting.slice(0, at),
    id = at < 0 ? '' : setting.slice(at + 1);
  if (id && (key === 'chat_model' || key === 'chat_thinking')) return { kind: 'chat', id };
  if (BOT_CHANGEABLE_SETTINGS.has(key)) return { kind: 'setting' };
  if (
    id &&
    [
      'name',
      'model',
      'responsibility',
      'face',
      'schedule_prompt',
      'schedule',
      'bots_model',
    ].includes(key)
  )
    return { kind: 'bot', id };
  return { kind: 'workspace' };
}

export type ToolSpan = { from: number; to: number };

export function preferenceToolSpans(messages: readonly Message[]): ToolSpan[] {
  const results = new Map<string, number>();
  for (const m of messages)
    if (m.role === 'toolResult' && m.toolCallId && m.timestamp !== null)
      results.set(m.toolCallId, m.timestamp);
  return messages.flatMap((m) => {
    const from = m.timestamp;
    if (m.role !== 'assistant' || from === null) return [];
    return m.content.flatMap((block) => {
      const to =
        block.type === 'toolCall' && PREFERENCE_TOOLS.has(block.name ?? '')
          ? results.get(block.id ?? '')
          : undefined;
      return to === undefined ? [] : [{ from, to }];
    });
  });
}

export function chatPreferenceRecords(
  audit: readonly PreferenceAudit[],
  chatId: string,
  spans: readonly ToolSpan[],
  limit = 8,
): PreferenceAudit[] {
  const here = (row: PreferenceAudit): boolean => {
    if (row.batch !== null) return false;
    const scope = preferenceScope(row.setting);
    if (scope.kind === 'workspace') return false;
    if (scope.kind === 'chat') return scope.id === chatId;
    if (row.actor === 'undo') {
      const undone = audit
        .filter((other) => other.setting === row.setting && other.id < row.id)
        .sort((a, b) => b.id - a.id)[0];
      return undone ? here(undone) : false;
    }
    const at = row.created;
    return (
      row.actor === 'bot' && at !== null && spans.some((span) => span.from <= at && at <= span.to)
    );
  };
  return visiblePreferenceRecords(audit, Infinity).filter(here).slice(0, limit);
}

export function lastWorkspaceChange(
  audit: readonly PreferenceAudit[],
  setting: string,
): PreferenceAudit | null {
  return (
    visiblePreferenceRecords(audit, Infinity)
      .filter((row) => row.setting === setting)
      .sort((a, b) => b.id - a.id)[0] ?? null
  );
}

export function isSuperseded(
  row: Pick<PreferenceAudit, 'id' | 'setting'>,
  audit: readonly Pick<PreferenceAudit, 'id' | 'setting'>[],
): boolean {
  return audit.some((other) => other.setting === row.setting && other.id > row.id);
}

export function readable(
  value: string,
  models: readonly { provider: string; id: string; name: string }[] = [],
): string {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed === null || parsed === '') return 'not set';
    const model = ModelValue.safeParse(parsed);
    if (model.success) return modelName(model.data.provider, model.data.model, models);
    const list = z.array(ModelValue).safeParse(parsed);
    if (list.success)
      return list.data.map((m) => modelName(m.provider, m.model, models)).join(', ') || 'none';
    if (typeof parsed === 'boolean') return parsed ? 'on' : 'off';
    if (isStoredObject(value)) return 'changed';
    const plain = z.union([z.string(), z.number()]).safeParse(parsed);
    return plain.success ? String(plain.data) : value;
  } catch {
    return value || 'not set';
  }
}

export function actorWords(actor: string, botName: string | undefined): string {
  if (actor === 'undo') return 'undone';
  if (actor === 'bot') return `by ${botName || 'the bot'}`;
  if (actor === 'human') return 'by you';
  return `by ${actor}`;
}

export function nameChangeWords(
  row: Pick<PreferenceAudit, 'setting' | 'beforeValue' | 'afterValue'>,
): string | null {
  if (!row.setting.startsWith('name:')) return null;
  const read = (value: string): { name: string; aliases: string[] } | null => {
    try {
      const parsed: unknown = JSON.parse(value);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !('name' in parsed) ||
        typeof parsed.name !== 'string'
      )
        return null;
      const aliases =
        'aliases' in parsed && Array.isArray(parsed.aliases)
          ? parsed.aliases.flatMap((a: unknown) =>
              a && typeof a === 'object' && 'name' in a && typeof a.name === 'string'
                ? [a.name]
                : [],
            )
          : [];
      return { name: parsed.name, aliases };
    } catch {
      return null;
    }
  };
  const before = read(row.beforeValue),
    after = read(row.afterValue);
  if (!before || !after) return null;
  if (before.name !== after.name) return `Renamed ${before.name} → ${after.name}`;
  const afterNames = new Set(after.aliases);
  const released = before.aliases.filter((name) => !afterNames.has(name));
  if (released.length) return `Released old name ${released.join(', ')}`;
  const beforeNames = new Set(before.aliases);
  const restored = after.aliases.filter((name) => !beforeNames.has(name));
  return restored.length ? `Restored old name ${restored.join(', ')}` : null;
}

export function thinkingChangeWords(
  row: Pick<PreferenceAudit, 'setting' | 'beforeValue' | 'afterValue'>,
): string | null {
  if (!row.setting.startsWith('chat_thinking:')) return null;
  const level = (value: string) => {
    const words = value === 'null' ? 'automatic' : readable(value);
    return words.charAt(0).toUpperCase() + words.slice(1);
  };
  return `Thinking level: ${level(row.beforeValue)} → ${level(row.afterValue)}`;
}

export function scheduleChangeWords(
  row: Pick<PreferenceAudit, 'setting' | 'beforeValue' | 'afterValue'>,
  zone: string | null = null,
): string | null {
  if (!row.setting.startsWith('schedule:')) return null;
  type State = { prompt: string; spec: SpecLike; enabled: boolean };
  const read = (value: string): State | null | undefined => {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed === null) return null;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !('prompt' in parsed) ||
        typeof parsed.prompt !== 'string' ||
        !('spec' in parsed) ||
        !parsed.spec ||
        typeof parsed.spec !== 'object' ||
        !('type' in parsed.spec) ||
        typeof parsed.spec.type !== 'string'
      )
        return undefined;
      return {
        prompt: parsed.prompt,
        spec: SpecSchema.parse(parsed.spec),
        enabled: 'enabled' in parsed && parsed.enabled === true,
      };
    } catch {
      return undefined;
    }
  };
  const before = read(row.beforeValue),
    after = read(row.afterValue);
  if (before === undefined || after === undefined || (!before && !after)) return null;
  const name = (state: State) =>
    `“${state.prompt.length > 60 ? `${state.prompt.slice(0, 59)}…` : state.prompt}”`;
  if (!after) return `Deleted ${name(before!)}`;
  if (!before) return `Restored ${name(after)}`;
  const shape = (state: State) => describeSchedule(state.spec, zone);
  if (shape(before) !== shape(after))
    return `Changed ${name(after)}: ${shape(before)} → ${shape(after)}`;
  if (before.prompt !== after.prompt) return `Reworded ${name(before)} → ${name(after)}`;
  if (before.enabled !== after.enabled)
    return `${after.enabled ? 'Resumed' : 'Paused'} ${name(after)}`;
  return null;
}
