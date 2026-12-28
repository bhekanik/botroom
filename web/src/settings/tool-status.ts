import { STATE_LABEL, providerState, type VoiceProvider } from '@/voice';
import type { WebSearchSettings } from '@/web-search';
import type { AppleHealthSettings } from '@/settings/apple-health';
import type { HomeAssistantSettings } from '@/settings/home-assistant';
import type { WhatsAppSettings } from '@/settings/whatsapp';
import type { SettingsState } from '@/data';

export type ToolStatus = { value?: string; help?: string };

export function searchStatus(data: WebSearchSettings): ToolStatus {
  if (data.treg?.enabled && data.treg.readable) return { value: 'Treg on' };
  if (!data.connected) return { help: 'Add a key so bots can search the web.' };
  if (data.readable === false)
    return { value: 'Can’t read the key', help: 'Remove it and add it again.' };
  return { value: `Key ending ${data.last4 ?? '····'}` };
}

export function homeAssistantStatus(data: HomeAssistantSettings): ToolStatus {
  if (!data.connected) return { help: 'Connect Home Assistant to control your devices.' };
  if (data.readable === false)
    return { value: 'Can’t read the token', help: 'Remove it and add it again.' };
  return { value: data.host ?? 'Set up' };
}

export function healthSampleCount(count: number): string {
  return count === 1 ? '1 sample' : `${count.toLocaleString()} samples`;
}

export function appleHealthStatus(data: AppleHealthSettings): ToolStatus {
  if (!data.connected)
    return {
      value: 'Not set up',
      help: 'Sync sleep and exercise from Apple Watch or Fitbit Air.',
    };
  if (!data.enabled)
    return { value: 'Sync off', help: 'Your server is not accepting new samples.' };
  if (data.sync.totalSamples > 0)
    return {
      value: 'Synced',
      help: `${healthSampleCount(data.sync.totalSamples)} on your server.`,
    };
  return {
    value: 'Ready to sync',
    help: 'Waiting for your first sync from iPhone or Health Auto Export.',
  };
}

export function whatsappStatus(data: WhatsAppSettings): ToolStatus {
  if (data.status === 'connected') {
    const baseHelp = data.ownerPhone
      ? `Messages go to ${data.ownerPhone}.`
      : 'Ready to send messages.';
    return {
      value: data.botPhone ?? 'Connected',
      help: data.lastError ? `${baseHelp} ${data.lastError}` : baseHelp,
    };
  }
  if (data.status === 'pairing') {
    return { value: 'Pairing…', help: 'Scan the QR code or enter the pairing code.' };
  }
  if (data.status === 'connecting') {
    return {
      value: 'Connecting…',
      help: data.lastError ?? 'Restoring the linked WhatsApp session.',
    };
  }
  if (data.status === 'reconnecting') {
    return {
      value: 'Reconnecting…',
      help: data.lastError ?? 'Restoring the linked WhatsApp session.',
    };
  }
  if (data.status === 'logged_out') {
    return {
      value: 'Logged out',
      help: data.lastError ?? 'Link WhatsApp again to keep messaging.',
    };
  }
  if (data.status === 'error') {
    return { value: 'Needs attention', help: data.lastError ?? 'Pair WhatsApp again.' };
  }
  return {
    value: 'Not set up',
    help: 'Link a dedicated WhatsApp account so bots can message you.',
  };
}

export function voiceStatus(
  providers: readonly Pick<VoiceProvider, 'kind' | 'state' | 'isDefault'>[],
): ToolStatus {
  const status = (kind: 'stt' | 'tts' | 'call') => {
    const selected = providers.find((provider) => provider.kind === kind && provider.isDefault);
    return selected ? STATE_LABEL[providerState(selected.state)].toLowerCase() : 'unavailable';
  };
  return {
    help: `Live calls ${status('call')}. Read aloud ${status('tts')}. Dictation ${status('stt')}.`,
  };
}

type OutsideTool = SettingsState['outsideTools'][number];
export const JOB_SEARCH = 'job_search';

export const jobSearchTool = (tools: OutsideTool[]): OutsideTool | undefined =>
  tools.find((tool) => tool.id === JOB_SEARCH);

type Worker = SettingsState['workers'][number];
export type ComputerTools = { key: string; name: string; help: string; value: string };

export function computerTools(workers: Worker[]): ComputerTools[] {
  return workers.flatMap((worker) => {
    const tools = worker.tools;
    if (worker.revoked || !tools?.offered.length) return [];
    const capabilities = new Set(worker.inventory.capabilities);
    const names = tools.offered.map((tool) =>
      capabilities.has(`tool:${tool}`) ? tool : `${tool} (not found)`,
    );
    const enabled = new Set(tools.on);
    const on = tools.offered.filter((tool) => enabled.has(tool)).length;
    const value =
      on === tools.offered.length
        ? 'All on'
        : on === 0
          ? 'None on'
          : `${on} of ${tools.offered.length} on`;
    return [{ key: worker.id, name: worker.name || 'A computer', help: names.join(', '), value }];
  });
}

const GOOGLE_APPS: readonly (readonly [id: string, name: string, permission: string])[] = [
  ['gmail', 'Gmail', 'gmail_read'],
  ['googlecalendar', 'Calendar', 'calendar_read'],
  ['googledrive', 'Drive', 'drive_search'],
  ['googlesheets', 'Sheets', 'sheets_read'],
  ['googledocs', 'Docs', 'docs_read'],
];
type AppList = { apps: { id: string; connections: { state: string; access?: string[] }[] }[] };

export function googleStatus(workers: Worker[], connections?: AppList): string {
  const withCli = workers.filter(
    (worker) =>
      !worker.revoked && worker.tools?.on.some((tool) => tool === 'gog' || tool === 'gws'),
  );
  const computer = withCli
    .map((worker) => `${worker.name || 'Computer'} (${worker.online ? 'ready' : 'offline'})`)
    .join(', ');
  const connected = GOOGLE_APPS.filter(([id, , access]) =>
    connections?.apps.some((app) =>
      app.connections.some(
        (c) =>
          c.state === 'ready' &&
          (app.id === id || (app.id === 'googlesuper' && c.access?.includes(access))),
      ),
    ),
  ).map(([, name]) => name);
  return [
    connected.length ? `Google: ${connected.join(', ')}.` : '',
    computer ? `Google tools on ${computer}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
