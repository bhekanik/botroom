import { toolName } from '../../contracts/index.ts';
import {
  extractThinkingHeading,
  formatRunningTools,
  sanitizeStatusText,
  type RunningToolEntry,
  type TextRedactor,
} from '../bots/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { ViewValue, WatchedView } from './live-view.ts';

export const POST_TOOL_HOLD_MS = 1200;
export const MIN_DWELL_MS = 500;
export const SHOW_HINT_MS = 4500;
export const SHOW_THINKING_MS = 2500;

export type LiveStatusInput = {
  chatId: string;
  runId: string;
  now: number;
  allowDetailed?: boolean;
  hasTool: boolean;
  toolLabel: string | null;
  writing: boolean;
  reasoningHeading: string | null;
  narratedHint: string | null;
  todoStep: string | null;
};

export type LiveStatusResolution = {
  thinkingHint: string | null;
  silentMs: number;
};

type ChatStatusState = {
  runId: string;
  lastToolLabel: string | null;
  toolEndedAt: number | null;
  shownHint: string | null;
  displayedLabel: string | null;
  displayedAt: number;
  phaseStart: number;
  silentSince: number | null;
};

export class LiveStatusTracker {
  declare entries: Map<string, ChatStatusState>;
  declare pendingToolEnds: Map<
    string,
    { tool: string; label: string; runId: string | null; endedAt: number }
  >;
  declare postToolHoldMs: number;
  declare minDwellMs: number;
  declare showHintMs: number;
  declare showThinkingMs: number;

  constructor({
    postToolHoldMs = POST_TOOL_HOLD_MS,
    minDwellMs = MIN_DWELL_MS,
    showHintMs = SHOW_HINT_MS,
    showThinkingMs = SHOW_THINKING_MS,
  }: {
    postToolHoldMs?: number;
    minDwellMs?: number;
    showHintMs?: number;
    showThinkingMs?: number;
  } = {}) {
    this.entries = new Map();
    this.pendingToolEnds = new Map();
    this.postToolHoldMs = postToolHoldMs;
    this.minDwellMs = minDwellMs;
    this.showHintMs = showHintMs;
    this.showThinkingMs = showThinkingMs;
  }

  noteTool(
    chatId: string,
    tool: string | null,
    label: string | null,
    now: number,
    runId: string | null = null,
  ): void {
    if (tool) {
      const resolvedLabel = label || toolName(tool) || 'Running a tool';
      this.pendingToolEnds.set(chatId, { tool, label: resolvedLabel, runId, endedAt: now });
      const state = this.entries.get(chatId);
      if (state && (!runId || state.runId === runId)) {
        state.lastToolLabel = resolvedLabel;
        state.toolEndedAt = null;
      }
    } else {
      const pending = this.pendingToolEnds.get(chatId);
      if (pending) pending.endedAt = now;
      const state = this.entries.get(chatId);
      if (state && state.lastToolLabel && state.toolEndedAt === null) {
        state.toolEndedAt = now;
      }
    }
  }

  resolve(input: LiveStatusInput): LiveStatusResolution {
    const {
      chatId,
      runId,
      now,
      allowDetailed = true,
      hasTool,
      toolLabel,
      writing,
      reasoningHeading,
      narratedHint,
      todoStep,
    } = input;
    let state = this.entries.get(chatId);
    if (!state || state.runId !== runId) {
      state = {
        runId,
        lastToolLabel: null,
        toolEndedAt: null,
        shownHint: null,
        displayedLabel: null,
        displayedAt: 0,
        phaseStart: now,
        silentSince: null,
      };
      this.entries.set(chatId, state);
    }

    if (hasTool) {
      state.lastToolLabel = toolLabel;
      state.toolEndedAt = null;
      state.shownHint = null;
      state.displayedLabel = toolLabel;
      state.displayedAt = now;
      state.silentSince = null;
      this.pendingToolEnds.delete(chatId);
      return { thinkingHint: null, silentMs: 0 };
    }

    if (writing) {
      state.lastToolLabel = null;
      state.toolEndedAt = null;
      state.shownHint = null;
      state.displayedLabel = null;
      state.displayedAt = now;
      state.silentSince = null;
      this.pendingToolEnds.delete(chatId);
      return { thinkingHint: null, silentMs: 0 };
    }

    const pendingEnd = this.pendingToolEnds.get(chatId);
    if (pendingEnd) {
      if (!state.lastToolLabel && (!pendingEnd.runId || pendingEnd.runId === runId)) {
        state.lastToolLabel = allowDetailed
          ? pendingEnd.label
          : (toolName(pendingEnd.tool) ?? 'Running a tool');
        state.toolEndedAt = pendingEnd.endedAt;
      }
      this.pendingToolEnds.delete(chatId);
    }
    if (!allowDetailed && state.lastToolLabel) {
      state.lastToolLabel = null;
      state.toolEndedAt = null;
    }
    if (state.lastToolLabel && state.toolEndedAt === null) state.toolEndedAt = now;

    if (reasoningHeading) state.silentSince = null;
    else if (state.silentSince === null) state.silentSince = now;

    const silentMs = state.silentSince === null ? 0 : Math.max(0, now - state.silentSince);
    const candidate = reasoningHeading || narratedHint || todoStep || null;

    if (!candidate) {
      state.shownHint = null;
      if (
        state.lastToolLabel &&
        state.toolEndedAt !== null &&
        now - state.toolEndedAt < this.postToolHoldMs
      ) {
        if (state.displayedLabel !== state.lastToolLabel) {
          state.displayedLabel = state.lastToolLabel;
          state.displayedAt = now;
        }
        return { thinkingHint: state.lastToolLabel, silentMs };
      }
      state.lastToolLabel = null;
      state.toolEndedAt = null;
      if (state.displayedLabel !== null) {
        state.displayedLabel = null;
        state.displayedAt = now;
      }
      return { thinkingHint: null, silentMs };
    }

    state.lastToolLabel = null;
    state.toolEndedAt = null;

    const dwellElapsed = state.displayedAt === 0 || now - state.displayedAt >= this.minDwellMs;
    if (candidate !== state.shownHint) {
      if (dwellElapsed) {
        state.shownHint = candidate;
        state.phaseStart = now;
      }
    }

    const active = state.shownHint;
    if (!active) return { thinkingHint: null, silentMs };
    const cycle = this.showHintMs + this.showThinkingMs;
    const desired =
      cycle <= 0 || this.showThinkingMs <= 0
        ? active
        : Math.max(0, now - state.phaseStart) % cycle < this.showHintMs
          ? active
          : null;

    if (desired !== state.displayedLabel) {
      if (!dwellElapsed) return { thinkingHint: state.displayedLabel, silentMs };
      state.displayedLabel = desired;
      state.displayedAt = now;
    }

    return { thinkingHint: state.displayedLabel, silentMs };
  }

  prune(activeChatIds: ReadonlySet<string>): void {
    for (const chatId of this.entries.keys()) {
      if (!activeChatIds.has(chatId)) this.entries.delete(chatId);
    }
    for (const chatId of this.pendingToolEnds.keys()) {
      if (!activeChatIds.has(chatId)) this.pendingToolEnds.delete(chatId);
    }
  }

  clear(chatId?: string): void {
    if (chatId === undefined) {
      this.entries.clear();
      this.pendingToolEnds.clear();
    } else {
      this.entries.delete(chatId);
      this.pendingToolEnds.delete(chatId);
    }
  }
}

export type StatusNarratorHook = {
  current(chatId: string, runId: string): string | null;
  observeSilent(input: {
    chatId: string;
    runId: string;
    silentMs: number;
    activeStep: string | null;
  }): void;
  onActivity(chatId: string): void;
  revalidateAll?(): void;
};

type RunningInfo = { id: string; chatId: string; rootRunId?: string | null; created: number };

function activeTodoStep(
  db: DatabaseSync,
  chatId: string,
  rootRunId: string | null | undefined,
  redact?: TextRedactor | null,
): string | null {
  try {
    const row = db
      .prepare('SELECT revision,items,paused FROM conversation_goals WHERE chatId=?')
      .get(chatId) as { revision: number; items: string; paused: number } | undefined;
    if (!row || row.paused) return null;
    const extras = db
      .prepare('SELECT rootRunId,items FROM conversation_goal_extras WHERE chatId=? AND revision=?')
      .get(chatId, row.revision) as { rootRunId: string; items: string } | undefined;
    if (!extras || !extras.rootRunId) return null;
    if (rootRunId && extras.rootRunId !== rootRunId) return null;
    const rawItems = JSON.parse(extras.items) as unknown;
    if (!Array.isArray(rawItems)) return null;
    for (const item of rawItems) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as { status?: unknown; text?: unknown };
      if (entry.status === 'in_progress') return sanitizeStatusText(entry.text, 64, redact);
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveLiveWorkStatus({
  db,
  running,
  tools,
  runningTools,
  views,
  tracker,
  statusNarrator,
  redactForChat,
  isPrivateChat,
  now,
}: {
  db: DatabaseSync;
  running: ReadonlyMap<string, RunningInfo>;
  tools: ReadonlyMap<string, RunningToolEntry>;
  runningTools?: ReadonlyMap<string, readonly RunningToolEntry[]> | null;
  views: ReadonlyMap<string, WatchedView>;
  tracker: LiveStatusTracker;
  statusNarrator?: StatusNarratorHook | null;
  redactForChat?: ((chatId: string) => TextRedactor | null | undefined) | null;
  isPrivateChat?: ((chatId: string) => boolean) | null;
  now: number;
}): { toolLabels: Map<string, string>; thinkingHints: Map<string, string> } {
  const toolLabels = new Map<string, string>();
  const thinkingHints = new Map<string, string>();
  const activeIds = new Set(running.keys());
  tracker.prune(activeIds);

  for (const [chatId, run] of running) {
    const allowDetailed = isPrivateChat ? isPrivateChat(chatId) : true;
    const list = runningTools?.get(chatId);
    const single = tools.get(chatId);
    const rawItems = list?.length ? list : single ? [single] : [];
    const items = allowDetailed
      ? rawItems
      : rawItems.map((item) => ({
          tool: item.tool,
          label: toolName(item.tool) ?? 'Running a tool',
        }));
    const formatted = items.length ? formatRunningTools(items) : null;
    if (formatted) toolLabels.set(chatId, formatted.label);

    const watched = views.get(chatId);
    const writing = !!watched?.writing;
    const redact = redactForChat?.(chatId);
    const rawContent = watched?.live?.generation?.message?.content;
    const reasoningHeading = allowDetailed
      ? rawContent !== undefined
        ? extractThinkingHeading(rawContent, redact)
        : (watched?.heading ?? null)
      : null;
    const todoStep = allowDetailed ? activeTodoStep(db, chatId, run.rootRunId, redact) : null;
    const narratedHint = allowDetailed ? (statusNarrator?.current(chatId, run.id) ?? null) : null;

    if (formatted || writing || reasoningHeading) {
      statusNarrator?.onActivity(chatId);
    }

    const { thinkingHint, silentMs } = tracker.resolve({
      chatId,
      runId: run.id,
      now,
      allowDetailed,
      hasTool: !!formatted,
      toolLabel: formatted?.label ?? null,
      writing,
      reasoningHeading,
      narratedHint,
      todoStep,
    });
    if (thinkingHint) thinkingHints.set(chatId, thinkingHint);
    if (allowDetailed && !formatted && !writing && !reasoningHeading && silentMs > 0) {
      statusNarrator?.observeSilent({
        chatId,
        runId: run.id,
        silentMs,
        activeStep: todoStep,
      });
    }
  }

  return { toolLabels, thinkingHints };
}

export function liveThinkingHeading(view: ViewValue): string | null {
  return extractThinkingHeading(view?.docs?.['pi.live']?.generation?.message?.content);
}
