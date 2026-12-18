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
  people?: (() => Array<{ key: string; name?: string | null }>) | null;
  workItems?: {
    forChat?: (
      chatId: string,
      account: string,
      opts?: { limit?: number },
    ) => Array<{
      title: string;
      status: string;
      waitingOn?: string | null;
      nextAction?: string | null;
      priority?: number;
    }>;
    context?: (chatId: string, account: string) => string | null;
  } | null;
  userRequests?: {
    context?: (chatId: string, account: string | null) => string | null;
  } | null;
  conversationGoals?: {
    context?: (chatId: string, account: string, rootRunId?: string | null) => string | null;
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

export const DEFAULT_TOOL_CALL_TIMEOUT_MS = 90_000;
export const TOOL_TIMEOUT_HANDOFF =
  'This lookup is still running in the background because it needs more time than a live call allows. Tell the caller you are finishing it in the background and will post the full answer in chat shortly, and ask if they need anything else in the meantime.';

export async function waitForVoiceTurn(
  waitPromise: Promise<unknown>,
  signal: AbortSignal,
  timeoutMs?: number,
): Promise<'done' | 'timeout' | 'aborted'> {
  let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await new Promise<'done' | 'timeout' | 'aborted'>((resolve, reject) => {
      let settled = false;
      const finish = (value: 'done' | 'timeout' | 'aborted') => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      };
      const onAbort = () => finish('aborted');
      if (signal.aborted) {
        finish('aborted');
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      if (timeoutMs !== undefined && timeoutMs > 0) {
        timeoutTimer = setTimeout(() => finish('timeout'), timeoutMs);
        timeoutTimer.unref?.();
      }
      waitPromise.then(
        () => finish('done'),
        (err) => {
          if (!settled) {
            settled = true;
            signal.removeEventListener('abort', onAbort);
            reject(err);
          }
        },
      );
    });
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer);
  }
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

function preferredPersonName(accountName: string | null, aboutBlock: string | null): string | null {
  if (aboutBlock) {
    const nickname =
      /\b(?:goes by|prefers? to be called|known as)\s+["“]?([A-Z][A-Za-z0-9'-]{1,24})["”]?/.exec(
        aboutBlock,
      );
    if (nickname?.[1]) return nickname[1];
  }
  const clean = accountName?.trim();
  if (!clean || clean.includes('@')) return null;
  const first = clean.split(/\s+/)[0]?.trim();
  return first || null;
}

function pendingItemsSummary(
  runtime: RealtimeVoiceRuntime,
  account: string,
  chatId: string,
): string | null {
  const parts: string[] = [];
  try {
    const items = runtime.workItems?.forChat?.(chatId, account, { limit: 6 }) ?? [];
    if (items.length > 0) {
      const sorted = [...items].sort((a, b) => {
        const aWait = a.status === 'waiting' || a.waitingOn ? 1 : 0;
        const bWait = b.status === 'waiting' || b.waitingOn ? 1 : 0;
        if (aWait !== bWait) return bWait - aWait;
        return (b.priority ?? 0) - (a.priority ?? 0);
      });
      const lines = sorted.slice(0, 5).map((item) => {
        const detail = item.waitingOn
          ? `waiting on ${item.waitingOn}`
          : item.nextAction
            ? `next: ${item.nextAction.slice(0, 120)}`
            : item.status;
        return `- ${item.title} (${detail})`;
      });
      parts.push(lines.join('\n'));
    }
  } catch {}
  try {
    const reqs = runtime.userRequests?.context?.(chatId, account)?.trim();
    if (reqs) parts.push(reqs.slice(0, 500));
  } catch {}
  try {
    const goals = runtime.conversationGoals?.context?.(chatId, account)?.trim();
    if (goals) parts.push(goals.slice(0, 500));
  } catch {}
  const joined = parts.join('\n').trim();
  return joined ? joined.slice(0, 1200) : null;
}

export async function buildVoiceSystemPrompt(
  runtime: RealtimeVoiceRuntime,
  account: string,
  chatId: string,
  botId: string,
): Promise<{ botName: string; personName: string | null; prompt: string }> {
  const bot = runtime.store.bot(botId);
  const botName = bot?.name || 'Assistant';
  let accountName: string | null = null;
  try {
    const person = runtime.people?.()?.find((entry) => entry.key === account);
    accountName = person?.name?.trim() || null;
  } catch {}
  let aboutBlock: string | null = null;
  try {
    if (runtime.aboutYou?.applies?.(chatId, account).used) {
      aboutBlock = runtime.aboutYou.promptBlock?.(account, accountName) ?? null;
    }
  } catch {}
  const personName = preferredPersonName(accountName, aboutBlock);
  const personRef = personName || 'the person';
  const sections: string[] = [
    `You are ${botName}, speaking on a live phone call with ${personRef} inside Botroom. You already know and work with ${personRef} every day.`,
    'Speak like a familiar, trusted personal assistant and colleague, never like a call centre or a stranger. Never say "Thanks for calling", "This is your assistant", or formally re-introduce yourself on every call. Keep replies warm, natural, and concise — 1 to 3 short spoken sentences per turn unless asked to explain more. Never output markdown, bullet lists, or raw URLs when speaking.',
    'Whenever the person asks you to check real-time information, email, calendar, Home Assistant, files, web search, computers, browser tasks, remember a fact, or take any action, call the botroom_act tool. Never claim you lack a computer, browser, tool, or way to connect a service from memory alone; if the caller asks what you can access, whether you have a computer, or how to connect an app or account, call botroom_act so the full assistant runtime can check and give an accurate answer. For quick requests like sending a short message, noting a fact, or a single simple lookup, call botroom_act right away without saying "hold on" or "one minute". Only when a request clearly needs a slower multi-step lookup, say at most one short waiting line once for that turn, then stay silent until the result comes back or the caller speaks again. Never repeat filler lines like "one minute" or "hang tight" while waiting.',
    'Once the main reason for the call is clearly resolved and the conversation is wrapping up (before saying goodbye and calling end_call), check your Pending items section: if there is an important pending item waiting on them that has not been covered on this call, briefly and naturally bring up 1 or 2 ("By the way, before you go, ..."). Keep it brief, and if they say they are busy or want to go, drop it right away and say goodbye.',
    'When the caller says goodbye, asks you to hang up, or confirms they are done, say a brief friendly goodbye and call the end_call tool to hang up.',
  ];
  const capabilities = capabilitySummary(runtime, account, botId);
  if (capabilities) {
    sections.push(`Available tools and computers:\n${capabilities}`);
  }
  const pending = pendingItemsSummary(runtime, account, chatId);
  if (pending) {
    sections.push(`Pending items waiting on ${personRef} or open for this chat:\n${pending}`);
  }
  if (bot?.instructions?.trim()) {
    sections.push(`Bot instructions:\n${bot.instructions.trim().slice(0, 1500)}`);
  }
  if (aboutBlock) {
    sections.push(`About ${personRef}:\n${aboutBlock.slice(0, 1200)}`);
  }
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
  return { botName, personName, prompt: sections.join('\n\n') };
}
