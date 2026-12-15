import { getV1, postV1 } from '@/data/api';

export type DailyQuietWindow = {
  kind: 'daily';
  start: string;
  end: string;
  label?: string;
};

export type WeeklyQuietWindow = {
  kind: 'weekly';
  startDay: number;
  start: string;
  endDay: number;
  end: string;
  label?: string;
};

export type QuietWindow = DailyQuietWindow | WeeklyQuietWindow;

export type BotHeartbeatView = {
  botId: string;
  account: string;
  state: 'active' | 'dormant' | 'paused' | 'auto_paused';
  intervalMinutes: number;
  nextBeatAt: number | null;
  morningTime: string | null;
  quietWindows: QuietWindow[];
  botQuietWindows?: QuietWindow[];
  reason: string | null;
  agenda: string;
  agendaRevision: number;
  orientationDone: boolean;
  consecutiveSilent: number;
  consecutiveFailures: number;
  quotaHoldUntil: number | null;
  pausedByOwner: boolean;
  lastBeatAt: number | null;
  lastOutcome: 'no_change' | 'prepped' | 'notify' | 'needs_you' | 'blocked' | null;
  lastSummary: string | null;
  siblingChangeId: number | null;
  updated: number;
};

export type HeartbeatRunView = {
  id: string;
  botId: string;
  botName?: string;
  account: string;
  dueAt: number;
  trigger: 'orientation' | 'morning' | 'periodic' | 'manual';
  deskChatId: string | null;
  taskChatId: string | null;
  runId: string | null;
  status: 'pending' | 'running' | 'quiet' | 'prepped' | 'delivered' | 'failed' | 'interrupted';
  verdict: 'no_change' | 'prepped' | 'notify' | 'needs_you' | 'blocked' | null;
  summary: string | null;
  error: string | null;
  created: number;
  finished: number | null;
};

export type WorkspaceQuietHoursView = {
  account: string;
  windows: QuietWindow[];
  revision: number;
  updated: number | null;
};

export type UpcomingWakeView = {
  id: string;
  title: string;
  nextActionAt: number;
  status: string;
};

export type ActiveWatchView = {
  id: string;
  kind: 'url' | 'arrival';
  label: string;
  workItemId: string | null;
  nextCheckAt: number | null;
};

export type BotHeartbeatResponse = {
  heartbeat: BotHeartbeatView;
  workspaceQuietHours: WorkspaceQuietHoursView;
  recentRuns: HeartbeatRunView[];
  upcomingWakes?: UpcomingWakeView[];
  activeWatches?: ActiveWatchView[];
};

export type HeartbeatRunsResponse = {
  runs: HeartbeatRunView[];
  bots: (BotHeartbeatView & { botName: string })[];
  workspaceQuietHours: WorkspaceQuietHoursView;
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function describeQuietWindow(window: QuietWindow): string {
  const prefix = window.label ? `${window.label}: ` : '';
  if (window.kind === 'daily') return `${prefix}Daily ${window.start}–${window.end}`;
  const from = DAYS[window.startDay] ?? 'Sun';
  const to = DAYS[window.endDay] ?? 'Sun';
  return `${prefix}${from} ${window.start}–${to} ${window.end}`;
}

export function describeInterval(minutes: number): string {
  if (minutes < 60) return `every ${minutes} min`;
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return days === 1 ? 'daily' : `every ${days} days`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? 'hourly' : `every ${hours} hours`;
  }
  return `every ${minutes} min`;
}

export async function readBotHeartbeat(botId: string): Promise<BotHeartbeatResponse> {
  return (await getV1(
    `/api/v1/bots/${encodeURIComponent(botId)}/heartbeat`,
  )) as BotHeartbeatResponse;
}

export async function pauseBotHeartbeat(
  botId: string,
  paused: boolean,
): Promise<{ heartbeat: BotHeartbeatView }> {
  return (await postV1(`/api/v1/bots/${encodeURIComponent(botId)}/heartbeat/pause`, {
    paused,
  })) as { heartbeat: BotHeartbeatView };
}

export async function runBotHeartbeatNow(botId: string): Promise<{
  ran: boolean;
  reason?: string;
  status?: string;
  heartbeat: BotHeartbeatView;
}> {
  return (await postV1(`/api/v1/bots/${encodeURIComponent(botId)}/heartbeat/run`, {})) as {
    ran: boolean;
    reason?: string;
    status?: string;
    heartbeat: BotHeartbeatView;
  };
}

export async function setBotHeartbeatQuietHours(
  botId: string,
  quietWindows: QuietWindow[],
  expectedQuietWindows: QuietWindow[],
): Promise<{ heartbeat: BotHeartbeatView }> {
  return (await postV1(`/api/v1/bots/${encodeURIComponent(botId)}/heartbeat/quiet-hours`, {
    quietWindows,
    expectedQuietWindows,
  })) as { heartbeat: BotHeartbeatView };
}

export async function listHeartbeatRuns(botId?: string | null): Promise<HeartbeatRunsResponse> {
  const qs = botId ? `?botId=${encodeURIComponent(botId)}` : '';
  return (await getV1(`/api/v1/heartbeats/runs${qs}`)) as HeartbeatRunsResponse;
}

export async function readWorkspaceQuietHours(): Promise<WorkspaceQuietHoursView> {
  return (await getV1('/api/v1/settings/quiet-hours')) as WorkspaceQuietHoursView;
}

export async function setWorkspaceQuietHours(
  windows: QuietWindow[],
  expectedRevision?: number,
): Promise<WorkspaceQuietHoursView> {
  return (await postV1('/api/v1/settings/quiet-hours', {
    windows,
    ...(expectedRevision !== undefined ? { expectedRevision } : {}),
  })) as WorkspaceQuietHoursView;
}
