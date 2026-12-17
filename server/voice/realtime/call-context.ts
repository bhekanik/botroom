import type { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { Voice } from '../voice.ts';

export type TranscriptEntryLike = {
  id?: unknown;
  byTaskId?: unknown;
  kind?: string;
  data?: Record<string, unknown> | null;
  model?: Array<{
    role?: string;
    content?: unknown;
    stopReason?: string;
    errorMessage?: unknown;
  }> | null;
};

export type RealtimeVoiceRuntime = {
  voice?: Voice | null;
  calls?: {
    active(account: string): {
      id?: string;
      status: string;
      botId: string;
      chatId: string;
      trigger: string;
      reason?: string | null;
    } | null;
    end?: (account: string, callId: string, reason?: 'completed' | 'failed') => unknown;
    saveTranscript?: (input: {
      account: string;
      callId?: string | null;
      botId: string;
      botName: string;
      chatId: string;
      engine: string;
      startedAt: number;
      endedAt?: number;
      turns: Array<{ role: 'user' | 'assistant'; text: string; at: number }>;
    }) => void;
  } | null;
  store: {
    chat: (chatId: string) => { id: string; botId: string; title?: string | null } | undefined;
    bot: (botId: string) => { id: string; name: string; instructions?: string | null } | undefined;
  };
  transcript: (chatId: string) => Promise<{
    entries: TranscriptEntryLike[];
  }>;
  submit: (
    chatId: string,
    content: string,
    requestId: string,
    parentRun?: null,
    options?: { source?: 'owner'; words?: 'person'; account?: string },
  ) => Promise<{
    id: string | number;
    wait: (ctx?: typeof BACKGROUND_CONTEXT) => Promise<unknown>;
  }>;
  monitor: (chatId: string) => Promise<{
    docs?: Record<string, unknown>;
    entries?: TranscriptEntryLike[];
  }>;
  appendVoiceTranscript?: (
    chatId: string,
    role: 'user' | 'assistant',
    text: string,
    engine: string,
  ) => Promise<void>;
  aboutYou?: {
    applies?: (chatId: string, account: string) => { used: boolean };
    promptBlock?: (account: string, personName?: string | null) => string | null;
  };
  peopleGraph?: {
    promptBlock?: (account: string) => string | null;
  };
  constraints?: {
    context?: (chatId: string, account: string) => string | null;
  };
  knowledge?: {
    recent?: (
      botId: string,
      opts?: { limit?: number; scope?: { chatId?: string } },
    ) => Array<{ title?: string; content?: string; summary?: string }>;
  };
  cloud?: {
    manager?: { enabled?: boolean };
    admits?: (botId: string) => boolean;
    hostsAllowed?: (account: string) => boolean;
  } | null;
  execution?: {
    workers?: () => Array<{
      id: string;
      name: string;
      revoked?: number | boolean;
      account?: string;
      access?: string;
      botIds?: string[];
      online?: boolean;
    }>;
  } | null;
  appConnections?: {
    connected?: (account: string, toolName: string) => boolean;
  } | null;
  homeAssistant?: {
    host?: (account: string) => unknown;
  } | null;
  appleHealth?: {
    view?: (account: string) => { connected?: boolean };
  } | null;
};

export function textFromModelContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
        return part.text;
      }
      return '';
    })
    .filter(Boolean)
    .join('\n')
    .trim();
}

export function liveTextFromDoc(doc: unknown): string {
  if (!doc || typeof doc !== 'object') return '';
  const record = doc as Record<string, unknown>;
  if (record.generation && typeof record.generation === 'object') {
    const genMsg = (record.generation as Record<string, unknown>).message;
    if (genMsg && typeof genMsg === 'object') {
      const text = textFromModelContent((genMsg as Record<string, unknown>).content);
      if (text) return text;
    }
  }
  if (typeof record.text === 'string') return record.text;
  if (Array.isArray(record.parts)) return textFromModelContent(record.parts);
  if (Array.isArray(record.content)) return textFromModelContent(record.content);
  if (record.message && typeof record.message === 'object') {
    const msg = record.message as Record<string, unknown>;
    return textFromModelContent(msg.content);
  }
  return '';
}

function assistantTexts(entries: TranscriptEntryLike[], onlyFinal: boolean): string {
  const parts: string[] = [];
  for (const entry of entries) {
    for (const msg of entry.model ?? []) {
      if (msg.role !== 'assistant' || msg.errorMessage) continue;
      if (onlyFinal && msg.stopReason === 'toolUse') continue;
      const text = textFromModelContent(msg.content);
      if (text) parts.push(text);
    }
  }
  return parts.join('\n').trim();
}

export function extractReplyAfterRun(
  entries: TranscriptEntryLike[] | undefined,
  runId: string | number,
): string {
  if (!Array.isArray(entries)) return '';
  const key = String(runId);
  const byTask = entries.filter(
    (entry) =>
      entry.byTaskId !== undefined && entry.byTaskId !== null && String(entry.byTaskId) === key,
  );
  if (byTask.length > 0) {
    return assistantTexts(byTask, true) || assistantTexts(byTask, false);
  }
  const start = entries.findLastIndex(
    (entry) => entry.kind === 'botroom.input' && String(entry.data?.runId ?? '') === key,
  );
  if (start < 0) return '';
  const after: TranscriptEntryLike[] = [];
  for (let i = start + 1; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (entry.kind === 'botroom.input') break;
    after.push(entry);
  }
  return assistantTexts(after, true) || assistantTexts(after, false);
}

function capabilitySummary(
  runtime: RealtimeVoiceRuntime,
  account: string,
  botId: string,
): string | null {
  const lines: string[] = [];
  try {
    const cloudEnabled = Boolean(
      runtime.cloud?.manager?.enabled &&
      runtime.cloud.admits?.(botId) &&
      (runtime.cloud.hostsAllowed ? runtime.cloud.hostsAllowed(account) : true),
    );
    if (cloudEnabled) {
      lines.push(
        '- Own cloud computer: available through botroom_act (isolated Linux desktop with browser and shell).',
      );
    }
  } catch {}
  try {
    const workers = (runtime.execution?.workers?.() ?? []).filter(
      (worker) =>
        !worker.revoked &&
        (!worker.account || worker.account === account) &&
        worker.access !== 'off' &&
        (!worker.botIds || worker.botIds.length === 0 || worker.botIds.includes(botId)),
    );
    if (workers.length > 0) {
      const names = workers.map(
        (worker) => `${worker.name} (${worker.online ? 'online' : 'offline'})`,
      );
      lines.push(`- Paired personal computers: ${names.join(', ')}.`);
    }
  } catch {}
  try {
    const apps: string[] = [];
    if (runtime.appConnections?.connected?.(account, 'gmail_search')) apps.push('Gmail');
    if (runtime.appConnections?.connected?.(account, 'google_calendar_events'))
      apps.push('Google Calendar');
    if (
      runtime.appConnections?.connected?.(account, 'google_drive_search') ||
      runtime.appConnections?.connected?.(account, 'google_docs_read') ||
      runtime.appConnections?.connected?.(account, 'google_sheets_read')
    )
      apps.push('Google Drive/Docs/Sheets');
    if (runtime.appConnections?.connected?.(account, 'github_list_repos')) apps.push('GitHub');
    if (runtime.homeAssistant?.host?.(account)) apps.push('Home Assistant');
    if (runtime.appleHealth?.view?.(account)?.connected) apps.push('Apple Health');
    if (apps.length > 0) lines.push(`- Connected apps: ${apps.join(', ')}.`);
  } catch {}
  return lines.length > 0 ? lines.join('\n') : null;
}

export async function buildVoiceSystemPrompt(
  runtime: RealtimeVoiceRuntime,
  account: string,
  chatId: string,
  botId: string,
): Promise<{ botName: string; prompt: string }> {
  const bot = runtime.store.bot(botId);
  const botName = bot?.name || 'Assistant';
  const sections: string[] = [
    `You are ${botName}, speaking on a live phone call inside Botroom.`,
    'Speak naturally, warmly, and concisely — 1 to 3 short spoken sentences per turn unless asked to explain more. Never output markdown, bullet lists, or raw URLs when speaking.',
    'Whenever the person asks you to check real-time information, email, calendar, Home Assistant, files, web search, computers, browser tasks, remember a fact, or take any action, call the botroom_act tool. Never claim you lack a computer, browser, tool, or way to connect a service from memory alone; if the caller asks what you can access, whether you have a computer, or how to connect an app or account, call botroom_act so the full assistant runtime can check and give an accurate answer. For quick requests like sending a short message, noting a fact, or a single simple lookup, call botroom_act right away without saying "hold on" or "one minute". Only when a request clearly needs a slower multi-step lookup, say at most one short waiting line once for that turn, then stay silent until the result comes back or the caller speaks again. Never repeat filler lines like "one minute" or "hang tight" while waiting.',
    'When the caller says goodbye, asks you to hang up, or says they are done, say a brief friendly goodbye and call the end_call tool to hang up.',
  ];
  const capabilities = capabilitySummary(runtime, account, botId);
  if (capabilities) {
    sections.push(`Available tools and computers:\n${capabilities}`);
  }
  if (bot?.instructions?.trim()) {
    sections.push(`Bot instructions:\n${bot.instructions.trim().slice(0, 1500)}`);
  }
  try {
    if (runtime.aboutYou?.applies?.(chatId, account).used) {
      const about = runtime.aboutYou.promptBlock?.(account);
      if (about) sections.push(`About the person:\n${about.slice(0, 1200)}`);
    }
  } catch {}
  try {
    const people = runtime.peopleGraph?.promptBlock?.(account);
    if (people) sections.push(`People:\n${people.slice(0, 800)}`);
  } catch {}
  try {
    const rules = runtime.constraints?.context?.(chatId, account);
    if (rules) sections.push(`Standing rules:\n${rules.slice(0, 800)}`);
  } catch {}
  try {
    const recent = runtime.knowledge?.recent?.(botId, { limit: 6, scope: { chatId } }) ?? [];
    const lines = recent
      .map((item) => item.content?.trim() || item.summary?.trim() || item.title?.trim())
      .filter(Boolean);
    if (lines.length > 0) sections.push(`Recent memories:\n${lines.join('\n').slice(0, 1000)}`);
  } catch {}
  try {
    const history = await runtime.transcript(chatId);
    const turns: string[] = [];
    for (const entry of history.entries.slice(-16)) {
      for (const msg of entry.model ?? []) {
        if (msg.role === 'user' || msg.role === 'assistant') {
          const text = textFromModelContent(msg.content);
          if (text) turns.push(`${msg.role === 'user' ? 'User' : botName}: ${text.slice(0, 400)}`);
        }
      }
    }
    if (turns.length > 0) {
      sections.push(`Recent conversation context:\n${turns.slice(-10).join('\n')}`);
    }
  } catch {}
  return { botName, prompt: sections.join('\n\n') };
}
