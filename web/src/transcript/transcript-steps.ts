import { chatAttempts, type Block, type Message, type WorkspaceState } from '@/data';
import { z } from '@/lib/zod-config';
import { everydayNote, savedNote } from './everyday-steps';
import { NativeAgentArgs, stepLabel, textOf, toolStatus, type StepState } from './work';
import { delegationChat, delegationNote, delegationResult } from './delegation';
import { TASK_RESULT_STEP } from './step-summary';
import { parseSearch, searchChip, searchLabel } from './web-search';
import type { Row, Step } from './transcript-rows';

const SETTLED_JOB = /\b(?:Native|Worker) job (\S+) has settled\./;
const JOB_STATUS = /"status":"([a-z_]+)"/;
const RESULT_STATE = new Map<string, StepState>([
  ['completed', 'Done'],
  ['failed', 'Failed / inspect'],
  ['needs_review', 'Failed / inspect'],
  ['cancelled', 'Cancelled'],
]);

function queuedJobId(output: string): string | null {
  try {
    return QueuedJob.safeParse(JSON.parse(output)).data?.id ?? null;
  } catch {
    return null;
  }
}

export function foldTaskResult(text: string, messageKey: string, rows: Row[]): boolean {
  const jobId = SETTLED_JOB.exec(text)?.[1];
  const status = RESULT_STATE.get(JOB_STATUS.exec(text.slice(text.indexOf('\n{') + 1))?.[1] ?? '');
  if (!jobId || !status) return false;
  for (let at = rows.length - 1; at >= 0; at--) {
    const row = rows[at]!;
    if (row.kind !== 'steps' || !row.steps.some((s) => queuedJobId(s.output) === jobId)) continue;
    row.steps.push({
      id: `result-${messageKey}`,
      name: TASK_RESULT_STEP,
      label: 'Result came back',
      status,
      args: {},
      output: text,
      images: [],
      childChatId: null,
      note: null,
      limitReached: false,
      search: null,
    });
    return true;
  }
  return false;
}

const QueuedJob = z.looseObject({ id: z.string() });
function computerName(args: unknown, output: string, state: WorkspaceState): string | null {
  let workerId = NativeAgentArgs.safeParse(args).data?.workerId ?? null;
  if (!workerId) {
    let jobId: string | null = null;
    try {
      jobId = QueuedJob.safeParse(JSON.parse(output)).data?.id ?? null;
    } catch {}
    workerId = state.jobs.find((job) => job.id === jobId)?.workerId ?? null;
  }
  return state.workers.find((worker) => worker.id === workerId)?.name || null;
}

export function step(
  call: Block,
  result: Message | undefined,
  state: WorkspaceState,
  chatId: string,
  children: WorkspaceState['chats'],
): Step {
  const args = call.arguments ?? {};
  const output = result ? textOf(result.content) : '';
  const images = (result?.content ?? [])
    .filter(
      (c) => c.type === 'image' && c.data && /^image\/(png|jpeg|webp|gif)$/.test(c.mimeType ?? ''),
    )
    .map((c) => ({ data: c.data!, mimeType: c.mimeType! }));
  let exchange: Step['exchange'];
  let childChatId: string | null = null;
  let note: string | null = null,
    limitReached = false;
  if (call.name === 'message_bot' && args && typeof args === 'object') {
    const a = args as { bot?: unknown; message?: unknown };
    const target = state.bots.find((b) => b.id === a.bot || b.name === a.bot);
    const parsed = delegationResult(output);
    const child = delegationChat(children, parsed.chatId);
    exchange = {
      bot: typeof a.bot === 'string' ? a.bot : null,
      request: typeof a.message === 'string' ? a.message : null,
      reply: parsed.reply === 'No text reply.' ? null : parsed.reply,
      chatId: child?.id ?? parsed.chatId,
      taskId: parsed.taskId,
      failed: result?.isError === true,
      settled: result !== undefined,
    };
    const prefix = typeof a.message === 'string' ? a.message.slice(0, 90) : '';
    childChatId =
      child?.id ??
      children.find((c) => c.botId === target?.id && (!prefix || c.title.includes(prefix)))?.id ??
      null;
    note = delegationNote(
      parsed,
      state.models,
      childChatId ? chatAttempts(children.find((c) => c.id === childChatId)) : [],
    );
    limitReached = parsed.limitReached;
  }
  let search: Step['search'] = null;
  let label = stepLabel(
    call,
    state.bots,
    state.models,
    call.name === 'native_agent' ? computerName(args, output, state) : null,
  );
  let status = toolStatus(call, result, state, chatId);
  if (call.name === 'web_search') {
    const view = result && !result.isError ? parseSearch(output) : null;
    const { chip, state: chipState } = searchChip(view);
    label = searchLabel(args, view, !result);
    if (view) search = { ...view, chip };
    if (chipState) status = chipState;
  }
  if (call.name && result && !result.isError) note = everydayNote(call.name, output) ?? note;
  const saved = call.name && result && !result.isError ? savedNote(call.name, output) : null;
  return {
    ...(saved ? { saved } : {}),
    id: call.id ?? '',
    name: call.name ?? '',
    label,
    status,
    args,
    output,
    images,
    childChatId,
    exchange,
    note,
    limitReached,
    search,
  };
}
