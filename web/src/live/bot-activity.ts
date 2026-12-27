import { strongest, type Activity, type ActivityState } from '@/faces';
import { panelSnapshot, type WorkspaceState } from '@/data';
import { liveText, toolName } from '@/transcript';

type Derivable = Exclude<ActivityState, 'done'>;
const TERMINAL_JOB = ['completed', 'failed', 'cancelled', 'needs_review'];

export function botActivity(
  state: WorkspaceState,
  botId: string,
  selectedChatId: string | null,
): Activity {
  const chats = state.chats.filter((c) => c.botId === botId);
  const ids = new Set(chats.map((c) => c.id));
  const attention = (state.attention?.chats ?? []).filter((a) => ids.has(a.chatId));
  const needsYou = attention.reduce((n, a) => n + a.pending, 0);
  const failures = attention.reduce((n, a) => n + a.failures, 0);
  const candidates: {
    state: Derivable;
    chatId: string | null;
    label: string;
    since: number | null;
  }[] = [];
  const selected = chats.find((c) => c.id === selectedChatId);

  if (needsYou) {
    const item = (state.attention?.items ?? []).find(
      (i) => i.kind === 'input' && ids.has(i.chatId),
    );
    const what = item?.target.startsWith('intent-')
      ? 'Needs your answer'
      : item?.target.startsWith('setting-')
        ? 'Needs a setting from you'
        : item?.target.startsWith('credential-')
          ? 'Needs a credential from you'
          : item?.target.startsWith('computer-')
            ? 'Needs you in its browser'
            : 'Needs your approval';
    candidates.push({
      state: 'needs-you',
      chatId: item?.chatId ?? attention.find((a) => a.pending)?.chatId ?? null,
      label: needsYou === 1 ? what : `${what} · ${needsYou} waiting`,
      since: null,
    });
  }
  const failedChat = chats.find(
    (c) =>
      attention.some((a) => a.chatId === c.id && a.failures) &&
      ['failed', 'interrupted', 'expired'].includes(c.lastRunStatus ?? ''),
  );
  if (failures && failedChat) {
    const reason =
      failedChat.lastRunStatus === 'expired'
        ? 'run deadline reached'
        : failedChat.lastRunStatus === 'interrupted'
          ? 'interrupted'
          : 'the last run failed';
    candidates.push({
      state: 'failed',
      chatId: failedChat.id,
      label: `Couldn’t finish · ${reason}`,
      since: null,
    });
  }
  const busy = selected?.busy ? selected : chats.find((c) => c.busy);
  if (busy) {
    if (busy.id === selectedChatId) {
      const tool = state.progress?.tool;
      if (tool)
        candidates.push({
          state: 'working',
          chatId: busy.id,
          label: toolName(tool) || 'Running a tool',
          since: busy.runStarted,
        });
      else if (liveText(state.view))
        candidates.push({
          state: 'writing',
          chatId: busy.id,
          label: 'Writing a reply…',
          since: busy.runStarted,
        });
      else
        candidates.push({
          state: 'thinking',
          chatId: busy.id,
          label: 'Thinking…',
          since: busy.runStarted,
        });
    } else {
      candidates.push({
        state: 'working',
        chatId: busy.id,
        label: 'Working…',
        since: busy.runStarted,
      });
    }
  }
  if (selected) {
    const job = state.jobs.find(
      (j) => j.chatId === selected.id && !TERMINAL_JOB.includes(j.status),
    );
    if (job?.status === 'running')
      candidates.push({
        state: 'working',
        chatId: selected.id,
        label: `${job.input.engine || job.input.command || 'Computer task'} is running`,
        since: job.created,
      });
    else if (job && job.status.startsWith('waiting_') && job.status !== 'waiting_approval')
      candidates.push({
        state: 'waiting',
        chatId: selected.id,
        label: `Waiting · ${job.reason || job.status.replace('waiting_', '')}`,
        since: job.created,
      });
    if (
      state.intentQuestions.some(
        (q) =>
          q.chatId === selected.id &&
          q.status === 'answered' &&
          ['pending', 'submitting'].includes(q.delivery ?? ''),
      )
    ) {
      candidates.push({
        state: 'waiting',
        chatId: selected.id,
        label: 'Waiting to continue with your answer',
        since: null,
      });
    }
    if (
      state.dream?.jobs[0]?.status === 'running' ||
      state.dream?.jobs[0]?.status === 'recovery_waiting'
    ) {
      candidates.push({
        state: 'dreaming',
        chatId: selected.id,
        label: 'Dreaming',
        since: state.dream.jobs[0].created,
      });
    }
  }
  const computer = panelSnapshot(state).botComputers.get(botId);
  const fallbackChatId = selected?.id ?? chats.find((c) => !c.parentId && !c.groupId)?.id ?? null;
  if (computer?.needsYou && computer.controlledBy !== 'you') {
    candidates.push({
      state: 'needs-you',
      chatId: fallbackChatId,
      label: 'Needs you in its browser',
      since: null,
    });
  } else if (computer?.controlledBy === 'you') {
    candidates.push({
      state: 'working',
      chatId: fallbackChatId,
      label: 'You have control of its browser',
      since: null,
    });
  } else if (computer?.state === 'starting') {
    candidates.push({
      state: 'working',
      chatId: fallbackChatId,
      label: 'Starting its computer',
      since: null,
    });
  } else if (computer?.state === 'running') {
    candidates.push({
      state: 'working',
      chatId: fallbackChatId,
      label: 'Using its computer',
      since: null,
    });
  }
  const winner = strongest(candidates.map((c) => c.state));
  const chosen = candidates.find((c) => c.state === winner);
  const computerNeeds = computer?.needsYou && computer.controlledBy !== 'you' && !needsYou ? 1 : 0;
  return {
    state: winner,
    chatId: chosen?.chatId ?? null,
    label: chosen?.label ?? '',
    since: chosen?.since ? new Date(chosen.since).toISOString() : null,
    needsYou: needsYou + computerNeeds,
  };
}

export function latestChat(state: Pick<WorkspaceState, 'chats'>, botId: string) {
  return state.chats.find((c) => c.botId === botId && !c.parentId && !c.groupId) ?? null;
}
