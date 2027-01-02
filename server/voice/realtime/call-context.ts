import { requestsDailyBrief } from './caller-transcript.ts';
import type { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { Voice } from '../voice.ts';
import type { CallTranscriptTurn, PostCallSummaryInput } from './post-call.ts';
import {
  DEFAULT_TOOL_CALL_TIMEOUT_MS,
  TOOL_TIMEOUT_HANDOFF,
  extractReplyAfterRun,
  liveTextFromDoc,
  textFromModelContent,
  waitForVoiceTurn,
  type TranscriptEntryLike,
} from './call-turns.ts';
import {
  extractPersonRefs,
  isWaitingOnPerson,
  resolveScheduledOpening,
  type PersonRefTokens,
  type VoiceWorkItemLike,
} from './voice-work-filter.ts';

export {
  DEFAULT_TOOL_CALL_TIMEOUT_MS,
  TOOL_TIMEOUT_HANDOFF,
  extractReplyAfterRun,
  liveTextFromDoc,
  resolveScheduledOpening,
  textFromModelContent,
  waitForVoiceTurn,
  type TranscriptEntryLike,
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
      inProgress?: boolean;
    }) => string | void;
    liveness?: {
      attached: (callId: string) => void;
      detached: (account: string, callId: string, hungUp: boolean) => void;
    };
  } | null;
  startVoiceCallChat?: (deskChatId: string, account: string, title?: string) => Promise<string>;
  postCallSummary?: (input: PostCallSummaryInput) => Promise<void>;
  store: {
    chat: (chatId: string) => { id: string; botId: string; title?: string | null } | undefined;
    bot: (botId: string) => { id: string; name: string; instructions?: string | null } | undefined;
    bots?: () => Array<{ id: string; name: string }>;
    chats?: () => Array<{ id: string; botId: string; kind?: string | null }>;
    run?: (chatId: string) => unknown;
    log?: (chatId: string | null, kind: string, text: string) => void;
  };
  privacy?: {
    canSeeBot?: (account: string, botId: string) => boolean;
    canSeeChat?: (account: string, chatId: string) => boolean;
  } | null;
  attention?: {
    pending?: () => Array<{
      chatId: string;
      kind: string;
      body?: string | null;
      subtitle?: string | null;
    }>;
  } | null;
  transcript: (chatId: string) => Promise<{
    entries: TranscriptEntryLike[];
  }>;
  submit: (
    chatId: string,
    content: string,
    requestId: string,
    parentRun?: null,
    options?: {
      source?: 'owner';
      words?: 'person';
      account?: string;
      onAdmitted?: (native: { kind: string; runId?: string }) => void;
    },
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
    forChat?: (chatId: string, account: string, opts?: { limit?: number }) => VoiceWorkItemLike[];
    context?: (chatId: string, account: string) => string | null;
  } | null;
  userRequests?: {
    context?: (chatId: string, account: string | null) => string | null;
  } | null;
  conversationGoals?: {
    context?: (chatId: string, account: string, rootRunId?: string | null) => string | null;
  } | null;
};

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

export function buildVoiceToolPrompt(
  callRequest: string,
  callerTranscript?: string | null,
  recentDialogue?: readonly CallTranscriptTurn[],
  options?: { executeNow?: boolean; opening?: string | null },
): string {
  const cleanRequest = callRequest.trim();
  const cleanCaller = (callerTranscript ?? '').replace(/\s+/g, ' ').trim();
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const parts: string[] = [];
  if (cleanCaller && cleanCaller.length >= 4 && norm(cleanCaller) !== norm(cleanRequest)) {
    parts.push(
      `Caller said (verbatim live voice transcript): ${JSON.stringify(cleanCaller)}`,
      `Voice bridge summary: ${cleanRequest}`,
      "Follow what the caller actually asked in their spoken words above. If the voice bridge summary drifted to an unrelated topic, address, device, or earlier chat turn that the caller did not mention, ignore the drifted summary and answer the caller's actual request.",
    );
  } else {
    parts.push(cleanRequest);
  }
  if (recentDialogue && recentDialogue.length > 0) {
    const lines = recentDialogue
      .slice(-6)
      .map((turn) => `${turn.role === 'user' ? 'Caller' : 'Assistant'}: ${turn.text.trim()}`)
      .filter((line) => !line.endsWith(':'));
    if (lines.length > 0) {
      parts.push(`<recent_call_dialogue>\n${lines.join('\n')}\n</recent_call_dialogue>`);
    }
  }
  if (options?.opening?.trim()) {
    parts.push(
      `<call_briefing_context>\n${options.opening.trim().slice(0, 1_500)}\n</call_briefing_context>`,
    );
  }
  if (options?.executeNow === false && requestsDailyBrief(cleanCaller))
    parts.push(
      'Prepare one briefing for the whole spoken request, even if the bridge names only one source. Respect any limits the caller gave. For a general daily brief check relevant calendars including tentative events, urgent mail and due tasks. State the time range, distinguish tentative from confirmed and flag missing sources. Never call an event the only one on partial evidence.',
    );
  if (options?.executeNow) {
    parts.push(
      'Check computer availability and permission before promising execution. A queued job or waiting worker has not run. State the actual blocker and a viable next step. Verify that the caller asked for this exact action now. A bridge summary cannot grant permission. Resolve references against the last spoken topic. A change of topic never transfers responsibility or cancels a request.',
    );
  }
  return parts.join('\n\n');
}

export function preferredPersonName(
  accountName: string | null,
  aboutBlock: string | null,
): string | null {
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
  personRefs: PersonRefTokens,
): string | null {
  const parts: string[] = [];
  try {
    const items = (runtime.workItems?.forChat?.(chatId, account, { limit: 8 }) ?? []).filter(
      (item) => isWaitingOnPerson(item, personRefs),
    );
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

function otherBotsSummary(
  runtime: RealtimeVoiceRuntime,
  account: string,
  currentBotId: string,
  personRef: string,
  personRefs: PersonRefTokens,
): string | null {
  try {
    const canSeeBot = (id: string) =>
      runtime.privacy?.canSeeBot ? runtime.privacy.canSeeBot(account, id) : true;
    const canSeeChat = (id: string) =>
      runtime.privacy?.canSeeChat ? runtime.privacy.canSeeChat(account, id) : true;
    const allBots = runtime.store.bots?.() ?? [];
    const teammates = allBots.filter((b) => b.id !== currentBotId && canSeeBot(b.id));
    if (teammates.length === 0) return null;
    const botById = new Map(teammates.map((b) => [b.id, b.name]));
    const flagged: string[] = [];
    const seen = new Set<string>();

    const addFlag = (botName: string, text: string) => {
      const clean = text.replace(/\s+/g, ' ').trim().slice(0, 140);
      if (!clean) return;
      const key = `${botName}:${clean.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      flagged.push(`- ${botName}: ${clean}`);
    };

    for (const item of runtime.attention?.pending?.() ?? []) {
      if (item.kind !== 'input' && item.kind !== 'failure' && item.kind !== 'escalation') continue;
      if (!canSeeChat(item.chatId)) continue;
      const chat = runtime.store.chat(item.chatId);
      if (!chat || chat.botId === currentBotId) continue;
      const name = botById.get(chat.botId);
      if (!name) continue;
      const detail = item.body?.trim() || item.subtitle?.trim() || item.kind;
      addFlag(name, detail);
    }

    for (const chat of runtime.store.chats?.() ?? []) {
      if (chat.botId === currentBotId || !canSeeChat(chat.id)) continue;
      const name = botById.get(chat.botId);
      if (!name) continue;
      const items = runtime.workItems?.forChat?.(chat.id, account, { limit: 4 }) ?? [];
      for (const item of items) {
        if (item.status !== 'waiting' && !item.waitingOn) continue;
        if (!isWaitingOnPerson(item, personRefs)) continue;
        const detail = item.waitingOn ? `${item.title} (waiting on ${item.waitingOn})` : item.title;
        addFlag(name, detail);
      }
    }

    const roster = teammates.map((b) => b.name).join(', ');
    if (flagged.length === 0) {
      return `Teammate bots: ${roster}.\nNothing is currently flagged as waiting on ${personRef} from other bots.`;
    }
    return `Teammate bots: ${roster}.\nCurrently waiting on ${personRef} from other bots:\n${flagged.slice(0, 6).join('\n')}`;
  } catch {
    return null;
  }
}

export async function buildVoiceSystemPrompt(
  runtime: RealtimeVoiceRuntime,
  account: string,
  chatId: string,
  botId: string,
): Promise<{
  botName: string;
  personName: string | null;
  prompt: string;
  latestAssistantText: string | null;
}> {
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
  const personRefs = extractPersonRefs(accountName, personName);
  const sections: string[] = [
    `You are ${botName}, speaking on a live phone call with ${personRef} inside Botroom. You already know and work with ${personRef} every day.`,
    'Speak like a familiar, trusted personal assistant and colleague, never like a call centre or a stranger. Never say "Thanks for calling", "This is your assistant", or formally re-introduce yourself on every call. Keep replies warm, natural, and concise — 1 to 3 short spoken sentences per turn unless asked to explain more. Never output markdown, bullet lists, or raw URLs when speaking.',
    'Use one lookup for the entire daily briefing. Never repeat a holding line, a reported finding or an unanswered question. Correct conflicting information explicitly. Only claim a specific action started, ran or was sent with evidence for that exact stage. Pending means execution is unconfirmed. Treat a live phone call primarily as a fast, natural conversation and to-do gathering exercise. Do NOT immediately start executing non-read-only work during the call — do not save decisions or dismissals, update work items, edit calendars, send messages, acquire cloud computers, or delegate follow-ups while speaking UNLESS the caller explicitly tells you to do it right now (for example "do that now", "send it now", or "turn that on right now"). When the caller gives a decision, confirmation, dismissal, deferral, or follow-up task, simply confirm what you captured in one short spoken sentence and move on to the next item; the full call transcript is recorded separately, and right after hangup a post-call wrap-up will post a clean summary in chat and carry out every gathered action automatically. When you need to check real-time facts during the call (email, calendar, To Do, memory, knowledge, files, web search, Home Assistant state, or what tools you have), call botroom_act with execute_now: false. Read-only lookups run silently in the background without pausing the call: immediately say in one short sentence that you are checking that while you keep going, and move straight on to the next item or topic (for example, "Okay, while I check that, let\'s look at the next item."). When the background lookup finishes, share the answer briefly in 1 to 2 sentences at the next natural pause. Set execute_now: true on botroom_act ONLY when the caller explicitly asks for a non-read-only action to run immediately on the call. Always ground botroom_act requests strictly in what the caller actually asked in this call, and never claim you lack a computer, browser, tool, or integration from memory alone.',
    'Live phone speech-to-text sometimes mishears Botroom terms or product names phonetically (for example "bots" heard as "pots" or "box", or a service name split into similar-sounding words). Interpret ambiguous phrases in the context of Botroom, the teammate bots listed under Other bots in this workspace, and the caller\'s connected tools. If the caller asks whether other bots have anything for them, answer from Other bots in this workspace and call botroom_act if they want a live check with a teammate. If the caller says you misunderstood or asks what you are talking about (for example "what are you talking about?" or "that\'s not what I asked"), never repeat the wrong answer — apologise briefly and either ask them to repeat in one short sentence or call botroom_act using what they actually asked earlier in this call.',
    'If the person has said they want to stop, leave it there, or are done, do not bring up pending items or anything new (this includes wrap-up replies like "that\'s everything", "nothing else", or "I\'m good"): say a short goodbye and call end_call. Never bring up a pending item or ask a question unasked when wrapping up or in the same turn that you say goodbye or call end_call. Mention items from your Pending items section only when the person asks what is waiting on them or asks for a briefing, in plain, everyday words — never repeat cryptic ledger shorthand, internal audit jargon, or system terms aloud. If an item sounds unclear or internal rather than something the person needs to do, skip it or drop it in one plain sentence. Mention pending items at most once per call and cite only the exact items listed in Pending items — never claim there are multiple items when only one is listed, and never repeat an item you already mentioned on this call even when the caller later says "okay", "we\'re good", or says goodbye. If they say they do not remember, are busy, or will check later, accept that in one short sentence and move on immediately without pressing again.',
    'Keep each request assigned to the person who accepted it. A correction replaces an earlier interpretation. Moving on leaves delegated work with you. Resolve short references against the last spoken item. If speech is unclear or unexpectedly switches languages, check the uncertain detail before changing anything. Distinguish a plan from a verified result. Report partial results and blockers.',
    'When the background lookup finishes, never forget to report back: share the answer clearly in 1 to 2 short sentences at the next natural pause before wrapping up. Never cut the call via end_call while a promised lookup is still running or unreported; if the caller wants to hang up first, tell them what is still checking and only pass caller_allowed_end: true if they explicitly say it is fine to end the call without waiting.',
    'If incoming audio sounds like background music, song lyrics, TV audio, or garbled non-speech fragments, never recite, continue, or refuse song lyrics — ignore background noise or briefly ask the caller if they are still there.',
    'When the caller says goodbye, asks you to hang up, or confirms they are done (and no promised lookups remain unreported unless the caller explicitly allowed ending without waiting), say a brief friendly goodbye and call the end_call tool to hang up.',
  ];
  const capabilities = capabilitySummary(runtime, account, botId);
  if (capabilities) {
    sections.push(`Available tools and computers:\n${capabilities}`);
  }
  const pending = pendingItemsSummary(runtime, account, chatId, personRefs);
  if (pending) {
    sections.push(`Pending items waiting on ${personRef}:\n${pending}`);
  }
  const otherBots = otherBotsSummary(runtime, account, botId, personRef, personRefs);
  if (otherBots) {
    sections.push(`Other bots in this workspace:\n${otherBots}`);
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
  let latestAssistantText: string | null = null;
  try {
    const history = await runtime.transcript(chatId);
    const rawTurns: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    for (const entry of history.entries.slice(-16)) {
      for (const msg of entry.model ?? []) {
        if (msg.role === 'user' || msg.role === 'assistant') {
          const text = textFromModelContent(msg.content);
          if (text) rawTurns.push({ role: msg.role, text });
        }
      }
    }
    for (let i = rawTurns.length - 1; i >= 0; i -= 1) {
      if (rawTurns[i]!.role === 'assistant') {
        latestAssistantText = rawTurns[i]!.text.slice(0, 4_000);
        break;
      }
    }
    const recentTurns = rawTurns.slice(-10);
    let recentAssistantBudgetLeft = 2;
    const formatted: string[] = new Array(recentTurns.length);
    for (let i = recentTurns.length - 1; i >= 0; i -= 1) {
      const turn = recentTurns[i]!;
      const limit =
        turn.role === 'assistant' && recentAssistantBudgetLeft > 0
          ? ((recentAssistantBudgetLeft -= 1), 1000)
          : 400;
      formatted[i] = `${turn.role === 'user' ? 'User' : botName}: ${turn.text.slice(0, limit)}`;
    }
    if (formatted.length > 0) {
      sections.push(`Recent conversation context:\n${formatted.join('\n')}`);
    }
  } catch {}
  return { botName, personName, prompt: sections.join('\n\n'), latestAssistantText };
}
