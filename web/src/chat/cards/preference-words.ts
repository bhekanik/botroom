import type { PreferenceAudit, WorkspaceState } from '@/data';
import {
  actorWords,
  botsModelWords,
  nameChangeWords,
  objectChangeWords,
  scheduleChangeWords,
  thinkingChangeWords,
} from '@/transcript';

const SETTING_NAMES: Record<string, string> = {
  responsibility: 'Instructions',
  model: 'Default model',
  chat_model: 'Chat model',
  chat_thinking: 'Thinking level',
  face: 'Face',
  schedule_prompt: 'Schedule',
  schedule: 'Schedule',
  timezone: 'Workspace timezone',
  view: 'Technical details',
  voice: 'Voice',
  about_you: 'About you',
  page_expiry: 'Page expiry (days)',
  bot_notifications: 'Notifications',
  models: 'Workspace model setting',
  background_models: 'Background model',
  model_fallback: 'Fallback models',
  model_routes: 'Same model first',
  doctor: 'Doctor',
  doctor_nightly: 'Doctor’s nightly time',
};

const AT_REQUEST = new Set([
  'model',
  'chat_model',
  'schedule',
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

export function settingKey(row: PreferenceAudit): string {
  return row.setting.split(':')[0] ?? '';
}

export function settingTitle(key: string): string {
  const setting = Object.hasOwn(SETTING_NAMES, key)
    ? SETTING_NAMES[key]!
    : key.replaceAll('_', ' ') || 'preference';
  return setting.charAt(0).toUpperCase() + setting.slice(1);
}

export function renamedWords(row: PreferenceAudit, state: WorkspaceState) {
  return (
    botsModelWords(row, state.models) ??
    nameChangeWords(row) ??
    thinkingChangeWords(row) ??
    scheduleChangeWords(row, state.settings.timezone) ??
    objectChangeWords(row)
  );
}

export function changedBy(row: PreferenceAudit, renamed: boolean, botName: string | undefined) {
  const words = actorWords(row.actor, botName);
  return row.actor === 'bot' && (renamed || AT_REQUEST.has(settingKey(row)))
    ? `${words} at your request`
    : words;
}
