import { z } from '@/lib/zod-config';
import {
  joinWords,
  requirementsWords,
  type Block,
  type Chat,
  type Message,
  type WorkspaceState,
} from '@/data';
import { toolName } from '../../../contracts/display/step-words.ts';
import {
  blockingPendingFeedback,
  countPendingRequests,
  passiveProposalFeedback,
  type PendingFeedback,
  type PendingFeedbackState,
} from './pending-feedback';

export { toolName, type PendingFeedback };

const STATUS_TOOLS = new Set([
  'ask_user',
  'request_credential',
  'native_agent',
  'worker_command',
  'computer_run',
  'workspace_file',
  'job_status',
  'propose_schedule',
  'request_workspace_timezone',
  'propose_skill',
  'change_setting',
  'propose_setting',
  'set_responsibility',
  'propose_permission',
  'propose_access',
  'ms_todo',
  'cloud_acquire',
  'sheet_create',
]);
const IMPOSSIBLE_VISIBLE_MS = 10 * 60_000;
const TERMINAL_JOB = ['completed', 'failed', 'cancelled', 'needs_review'];

export type StepState =
  | 'Failed / inspect'
  | 'Unsupported / setup needed'
  | 'Needs your answer'
  | 'Needs approval'
  | 'Pending'
  | 'Cancelled'
  | 'Denied'
  | 'Expired / changed'
  | 'Applied'
  | 'Answered'
  | 'Scheduled'
  | 'Paused'
  | 'Done'
  | 'Working';

export function textOf(blocks: Block[]): string {
  return blocks
    .filter((c) => c.type === 'text' && c.text)
    .map((c) => c.text)
    .join('\n');
}

export function toolStatus(
  call: Block,
  result: Message | undefined,
  state: Pick<WorkspaceState, 'policyCards' | 'intentQuestions' | 'settingCards'> &
    Partial<Pick<WorkspaceState, 'skillProposals' | 'jobs' | 'credentialRequests'>>,
  chatId: string | null,
): StepState {
  const output = result ? textOf(result.content) : '';
  let jobState: string | undefined;
  if (call.name && STATUS_TOOLS.has(call.name) && output) {
    try {
      const value: unknown = JSON.parse(output);
      if (value && typeof value === 'object') {
        const v = value as { status?: unknown; card?: { id?: unknown }; id?: unknown };
        if (typeof v.status === 'string') jobState = v.status;
        const id = v.card?.id ?? v.id;
        const actual = [
          ...state.policyCards,
          ...state.intentQuestions,
          ...state.settingCards,
          ...(state.credentialRequests ?? []),
          ...(state.skillProposals ?? []),
        ].find((card) => card.id === id && card.chatId === chatId);
        if (actual && actual.status !== 'pending') jobState = actual.status;
        const job = state.jobs?.find((j) => j.id === id && j.chatId === chatId);
        if (job && !actual) jobState = job.status === 'completed' ? 'done' : job.status;
      }
    } catch {}
  }
  if (result?.isError || jobState === 'failed' || jobState === 'needs_review')
    return 'Failed / inspect';
  if (jobState === 'unsupported') return 'Unsupported / setup needed';
  if (jobState === 'needs_input') return 'Needs your answer';
  if (jobState === 'waiting_approval' || jobState === 'needs_owner_approval')
    return 'Needs approval';
  if (
    jobState?.startsWith('waiting_') ||
    ['pending', 'queued', 'running', 'cancelling'].includes(jobState ?? '')
  )
    return 'Pending';
  if (jobState === 'cancelled') return 'Cancelled';
  if (jobState === 'denied') return 'Denied';
  if (jobState === 'expired' || jobState === 'invalidated') return 'Expired / changed';
  if (jobState === 'applied') return 'Applied';
  if (jobState === 'answered' || jobState === 'saved') return 'Answered';
  if (jobState === 'scheduled') return 'Scheduled';
  if (jobState === 'paused') return 'Paused';
  return result ? 'Done' : 'Working';
}

export const NativeAgentArgs = z.looseObject({
  engine: z.enum(['codex', 'claude']).optional().catch(undefined),
  workerId: z.string().optional().catch(undefined),
});
const ENGINES = { codex: 'Codex', claude: 'Claude Code' } as const;

export function stepLabel(
  call: Block,
  bots: WorkspaceState['bots'],
  models?: WorkspaceState['models'],
  computer?: string | null,
): string {
  const args =
    call.arguments && typeof call.arguments === 'object'
      ? (call.arguments as Record<string, unknown>)
      : {};
  const native = call.name === 'native_agent' ? NativeAgentArgs.safeParse(call.arguments) : null;
  if (native?.success && native.data.engine) {
    const engine = ENGINES[native.data.engine];
    return computer ? `Working in ${engine} on ${computer}` : `Working in ${engine}`;
  }
  if (call.name === 'message_bot' && typeof args.bot === 'string' && args.bot) {
    const asking = `Asking ${bots.find((b) => b.id === args.bot || b.name === args.bot)?.name || 'a teammate'}`;
    const model =
      args.model && typeof args.model === 'object' ? (args.model as Record<string, unknown>) : null;
    return model && typeof model.id === 'string' && model.id
      ? `${asking} · asked to use ${models?.find((m) => m.provider === model.provider && m.id === model.id)?.name || model.id}`
      : asking;
  }
  return toolName(call.name) || call.name || 'Using a tool';
}

export type Feedback = {
  label: string;
  active: boolean;
  elapsed: string;
  failed?: true;
  job?: { id: string; kind: 'waiting' | 'no_eligible_computer' };
  activity?: true;
  pending?: PendingFeedback;
};
export type FeedbackInput = {
  state:
    | (Pick<WorkspaceState, 'view' | 'progress' | 'jobs'> &
        PendingFeedbackState &
        Partial<Pick<WorkspaceState, 'bots' | 'stopNotice'>>)
    | null;
  chatId: string | null;
  sending?: { started: number } | null;
  acceptedAt?: number | null;
  connectionLost?: boolean;
  statusProblem?: string;
  now?: number;
};

export function elapsedLabel(start: number | null | undefined, now: number): string {
  if (!start) return '';
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function liveText(view: WorkspaceState['view']): string {
  const live = view?.docs?.['pi.live'];
  const message =
    live && typeof live === 'object'
      ? (live as { generation?: { message?: { content?: unknown } } }).generation?.message
      : undefined;
  const content = Array.isArray(message?.content) ? message.content : [];
  return content
    .filter(
      (c): c is { type: 'text'; text: string } =>
        !!c && typeof c === 'object' && c.type === 'text' && typeof c.text === 'string',
    )
    .map((c) => c.text)
    .join('\n');
}

export function workFeedback({
  state,
  chatId,
  sending = null,
  acceptedAt = null,
  connectionLost = false,
  statusProblem = '',
  now = Date.now(),
}: FeedbackInput): Feedback {
  const chat = state?.chats.find((c) => c.id === chatId);
  if (connectionLost)
    return {
      label: 'Connection lost. Work may still be running; reconnecting…',
      active: false,
      elapsed: '',
      failed: true,
    };
  if (statusProblem)
    return {
      label: 'Status unavailable. Work state cannot be confirmed.',
      active: false,
      elapsed: '',
      failed: true,
    };
  if (sending)
    return {
      label: 'Sending your request',
      active: true,
      elapsed: elapsedLabel(sending.started, now),
    };
  if (!state) return { label: '', active: false, elapsed: '' };
  if (chat?.busy) {
    if (chat.runDeadline && now >= chat.runDeadline)
      return {
        label: 'Out of time. Waiting for it to stop.',
        active: false,
        failed: true,
        elapsed: elapsedLabel(chat.runStarted, now),
        activity: true,
      };
    const botActivity = state.bots?.find((b) => b.id === chat.botId)?.activity;
    const serverMatches = !!botActivity && botActivity.chatId === chatId && !!botActivity.label;
    const writing = !!liveText(state.view) || (serverMatches && botActivity.state === 'writing');
    const normalizeLabel = (value: string) =>
      value === 'Thinking…' ? 'Thinking' : value === 'Writing a reply…' ? 'Writing a reply' : value;
    const label =
      serverMatches && botActivity.state === 'working'
        ? normalizeLabel(botActivity.label)
        : state.progress?.tool
          ? toolName(state.progress.tool) || 'Running a tool'
          : writing
            ? 'Writing a reply'
            : serverMatches && botActivity.state === 'thinking'
              ? normalizeLabel(botActivity.label)
              : 'Thinking';
    return {
      label:
        chat.runStarted != null && now - chat.runStarted > 60000
          ? `${label} · taking longer than a minute`
          : label,
      active: true,
      elapsed: elapsedLabel(chat.runStarted, now),
    };
  }
  const pendingTotal = countPendingRequests(state, chat, chatId, now);
  const blocking = blockingPendingFeedback(state, chatId, now, pendingTotal);
  if (blocking) return blocking;
  const job = state.jobs.find((j) => !TERMINAL_JOB.includes(j.status));
  if (job)
    return {
      ...(job.status.startsWith('waiting_') && job.status !== 'waiting_approval'
        ? { job: { id: job.id, kind: 'waiting' as const } }
        : {}),
      label:
        job.status === 'waiting_approval'
          ? 'Needs your approval'
          : job.status.startsWith('waiting_')
            ? waitingText(job)
            : job.status === 'running'
              ? `${job.input.engine || job.input.command || 'Computer task'} is running`
              : `Task ${job.status}`,
      active: job.status === 'running',
      elapsed: elapsedLabel(job.created, now),
    };
  const passive = passiveProposalFeedback(state, chat, chatId, now, pendingTotal);
  if (passive) return passive;
  const latest = state.jobs
    .filter((j) => j.chatId === chatId)
    .reduce<(typeof state.jobs)[number] | undefined>(
      (a, b) => (!a || (b.created ?? 0) > (a.created ?? 0) ? b : a),
      undefined,
    );
  const missing =
    latest && now - (latest.created ?? 0) < IMPOSSIBLE_VISIBLE_MS
      ? noEligibleComputer(latest)
      : null;
  if (latest && missing)
    return {
      label: noEligibleComputerText(missing),
      active: false,
      elapsed: '',
      job: { id: latest.id, kind: 'no_eligible_computer' },
    };
  if (acceptedAt !== null)
    return { label: 'Request received', active: true, elapsed: elapsedLabel(acceptedAt, now) };
  return { active: false, elapsed: '', ...outcomeFeedback(chat, !!state.stopNotice) };
}

function outcomeFeedback(
  chat: Chat | undefined,
  unconfirmed: boolean,
): Pick<Feedback, 'label' | 'failed'> {
  switch (chat?.lastRunStatus) {
    case 'failed':
      if (unconfirmed) return { label: 'Couldn’t confirm this is done' };
      if (chat.doctor?.status === 'waiting') return { label: 'Will try again by itself' };
      return { label: 'Couldn’t finish', failed: true };
    case 'interrupted':
      return { label: 'The reply was cut off', failed: true };
    case 'expired':
      return { label: 'Ran out of time', failed: true };
    case 'cancelled':
      return { label: 'Stopped' };
    default:
      return { label: '' };
  }
}

export function canStopChat(
  chat: Chat | undefined | null,
  state: Pick<
    WorkspaceState,
    'credentialRequests' | 'intentQuestions' | 'policyCards' | 'todoOperations' | 'jobs'
  >,
): boolean {
  return (
    !!chat &&
    (chat.busy ||
      chat.pendingTeammateTask === true ||
      state.credentialRequests.some(
        (card) => card.chatId === chat.id && card.status === 'pending',
      ) ||
      state.intentQuestions.some(
        (card) =>
          card.chatId === chat.id &&
          (card.status === 'pending' ||
            (card.status === 'answered' &&
              ['pending', 'submitting'].includes(card.delivery ?? ''))),
      ) ||
      state.policyCards.some((card) => card.chatId === chat.id && card.status === 'pending') ||
      state.todoOperations.some(
        (operation) => operation.chatId === chat.id && operation.status === 'pending',
      ) ||
      state.jobs.some((job) => job.chatId === chat.id && !TERMINAL_JOB.includes(job.status)))
  );
}

export function noEligibleComputer(job: { status: string; result?: unknown }): string[] | null {
  if (job.status !== 'failed') return null;
  const result = job.result;
  if (!result || typeof result !== 'object') return null;
  const { code, missing } = result as { code?: unknown; missing?: unknown };
  if (code !== 'no_eligible_computer') return null;
  return Array.isArray(missing) ? missing.filter((c): c is string => typeof c === 'string') : [];
}

export function noEligibleComputerText(missing: readonly string[]): string {
  return missing.length
    ? `No computer can do this yet: it needs ${requirementsWords(missing)}`
    : 'No computer can do this yet';
}

export function waitingText(job: { status: string; reason: string }): string {
  if (job.status === 'waiting_dependency') return 'Waiting for an earlier task to finish';
  if (job.status === 'waiting_resource')
    return /reserved/i.test(job.reason)
      ? 'Waiting for another task on this folder to finish'
      : 'Waiting for a free computer';
  const entries = job.reason
    .split('; ')
    .map((part) => {
      const at = part.indexOf(': ');
      return at > 0 ? { name: part.slice(0, at), why: part.slice(at + 2) } : null;
    })
    .filter((e): e is { name: string; why: string } => !!e);
  const offline = entries.filter((e) => e.why === 'offline').map((e) => e.name);
  if (offline.length)
    return offline.length === 1 ? `${offline[0]} is offline` : `${joinWords(offline)} are offline`;
  const missing = entries.flatMap((e) =>
    e.why.startsWith('missing ') ? [e.why.slice('missing '.length).split(', ')] : [],
  );
  if (missing.length) {
    const shared = missing[0]!.filter((c) => missing.every((list) => list.includes(c)));
    return `Waiting for a computer with ${requirementsWords(shared.length ? shared : [...new Set(missing.flat())])}`;
  }
  if (entries.some((e) => e.why.startsWith('bot not authorized')))
    return 'Waiting for a computer this bot is allowed to use';
  if (entries.some((e) => e.why.startsWith('session belongs')))
    return 'Waiting for the computer that holds this session';
  return 'Waiting for a computer';
}
