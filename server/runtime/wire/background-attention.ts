import {
  Attention,
  describeApprovalPayload,
  describePolicyCardPayload,
  extractQuestionOptions,
  formatNotificationBody,
  formatNotificationSubtitle,
  formatQuestionNotificationBody,
} from '../../notifications/index.ts';
import { quietMessages } from '../../conversation/index.ts';
import { groupPass } from '../../groups/index.ts';
import { grantWords } from '../../policy/index.ts';
import { heartbeatDeskOf, wakeDeskOf } from '../../work/index.ts';
import type { PiEntry, PiMessage } from '../../conversation/index.ts';
import type { AttentionItem } from '../../notifications/index.ts';
import type { Late } from './late.ts';
import type { BackgroundInput } from './background-options.ts';
import type { wireDreaming } from './background-dreaming.ts';

type Extra = {
  ownChatOf: ReturnType<typeof wireDreaming>['ownChatOf'];
};

export function wireAttention(before: BackgroundInput, late: Late, extra: Extra) {
  const {
    clock,
    store,
    execution,
    groups,
    skillProposals,
    interactions,
    scheduleRuns,
    credentialRequests,
    cloud,
    constraints,
    live,
    monitor,
    quietCards,
    appConnections,
  } = before;
  const { ownChatOf } = extra;
  function crossingOf(raw: string) {
    let offer = null;
    try {
      offer = JSON.parse(raw)?.capabilityOffer ?? null;
    } catch {
      return {};
    }
    if (!offer || !['net.read', 'net.send'].includes(offer.sink)) return {};
    const words = grantWords(offer.scope);
    if (words)
      return { crossing: `${words.charAt(0).toUpperCase()}${words.slice(1)}`.slice(0, 200) };
    const targets = (
      offer.sink === 'net.send' && offer.scope?.recipients?.length
        ? offer.scope.recipients
        : (offer.scope?.hosts ?? [])
    ).filter((value: unknown) => typeof value === 'string');
    return targets.length
      ? {
          crossing: `${offer.sink === 'net.read' ? 'Read from' : 'Send to'} ${targets.join(', ').slice(0, 200)}`,
        }
      : {};
  }
  const quietRules = (chatId: string) => (groups.groupOfChat(chatId) ? { pass: groupPass } : {});
  const attention = new Attention(store, {
    now: clock,
    monitor,
    skips: (id) => !!scheduleRuns.forTask(id),
    taskChats: () => scheduleRuns.taskChats(),
    doctorSuperseded: (chatId, runId) => late.doctor.supersededHandoff(chatId, runId),
    doctorJudged: (chatId, runId) => late.doctorJudge.closedRun(chatId, runId),
    quietIn: (chatId, entries) => {
      const quiet = quietMessages(entries as PiEntry[], quietCards(chatId), quietRules(chatId));
      return (message) => quiet.has(message as PiMessage);
    },
    pending: () => {
      const pending: AttentionItem[] = [];
      for (const row of store.db
        .prepare(
          "SELECT id,chatId,created AS at,deadline FROM intent_questions WHERE status='pending'",
        )
        .all() as { id: string; chatId: string; at: number; deadline: number }[]) {
        const view = interactions.question(row.id);
        if (view?.status === 'pending') {
          const current = view.questions?.[view.step] ?? view.questions?.[0];
          const options = extractQuestionOptions(current?.options);
          pending.push({
            id: row.id,
            chatId: row.chatId,
            at: row.at,
            kind: 'input',
            target: `intent-${row.id}`,
            body: formatQuestionNotificationBody(current?.question, current?.options) ?? null,
            expiresAt: row.deadline,
            priority: 'normal',
            ...(options.length ? { options } : {}),
          });
        }
      }
      for (const row of store.db
        .prepare(
          "SELECT id,chatId,created AS at,deadline,payload FROM credential_requests WHERE status='pending'",
        )
        .all() as { id: string; chatId: string; at: number; deadline: number; payload: string }[]) {
        if (credentialRequests.view(credentialRequests.row(row.id)!).status === 'pending') {
          let body: string | null = null;
          try {
            const parsed = JSON.parse(row.payload) as { label?: string; purpose?: string };
            const label = parsed.label?.trim();
            const purpose = parsed.purpose?.trim();
            body =
              formatNotificationBody(
                label && purpose ? `Needs ${label}: ${purpose}` : (label ?? purpose),
              ) ?? null;
          } catch {}
          pending.push({
            id: row.id,
            chatId: row.chatId,
            at: row.at,
            kind: 'input',
            target: `credential-${row.id}`,
            body,
            expiresAt: row.deadline,
            priority: 'normal',
          });
        }
      }
      const credentialChats = new Set(
        pending.filter((item) => item.target.startsWith('credential-')).map((item) => item.chatId),
      );
      for (const computer of cloud.manager.data.computers) {
        if (
          computer.state !== 'running' ||
          !computer.lease ||
          computer.control ||
          !computer.needsHuman
        )
          continue;
        const binding = store.db
          .prepare('SELECT chatId, owner FROM cloud_bindings WHERE id=?')
          .get(computer.lease.jobId) as { chatId: string; owner: number } | undefined;
        if (!binding || binding.owner || credentialChats.has(binding.chatId)) continue;
        pending.push({
          id: computer.lease.jobId,
          chatId: binding.chatId,
          kind: 'input',
          target: `computer-${computer.lease.jobId}`,
          at: computer.needsHuman.at,
        });
      }
      for (const row of store.db
        .prepare(
          "SELECT id,chatId,created AS at,deadline,payload FROM policy_cards WHERE status='pending' AND deadline>?",
        )
        .all(Date.now()) as {
        id: string;
        chatId: string;
        at: number;
        deadline: number;
        payload: string;
      }[]) {
        const { payload, deadline, ...item } = row;
        const crossed = crossingOf(payload);
        pending.push({
          ...item,
          kind: 'input',
          target: `policy-${row.id}`,
          ...crossed,
          body: describePolicyCardPayload(payload, crossed.crossing) ?? null,
          expiresAt: deadline,
          priority: 'normal',
        });
      }
      for (const row of store.db
        .prepare("SELECT id,chatId,created AS at,payload FROM setting_cards WHERE status='pending'")
        .all() as { id: string; chatId: string; at: number; payload: string }[]) {
        let body: string | null = null;
        try {
          const parsed = JSON.parse(row.payload) as {
            change?: { title?: string; reason?: string };
            schedule?: { prompt?: string };
          };
          const title = parsed.change?.title?.trim();
          const reason = parsed.change?.reason?.trim();
          body =
            formatNotificationBody(
              title && reason
                ? `${title}: ${reason}`
                : (title ??
                    (parsed.schedule?.prompt
                      ? `Set workspace timezone for: ${parsed.schedule.prompt}`
                      : 'Set workspace timezone')),
            ) ?? null;
        } catch {}
        pending.push({
          id: row.id,
          chatId: row.chatId,
          at: row.at,
          kind: 'input',
          target: `setting-${row.id}`,
          body,
        });
      }
      for (const row of store.db
        .prepare(
          "SELECT a.id,j.chatId,a.payload,a.created AS at FROM execution_approvals a JOIN execution_jobs j ON j.id=a.jobId WHERE a.status='pending'",
        )
        .all() as { id: string; chatId: string; payload: string; at: number }[]) {
        const parsed = JSON.parse(row.payload) as { deadline?: number };
        if ((parsed.deadline ?? 0) > Date.now())
          pending.push({
            id: row.id,
            chatId: row.chatId,
            kind: 'input',
            target: `approval-${row.id}`,
            at: row.at,
            body: describeApprovalPayload(parsed) ?? null,
            expiresAt: parsed.deadline ?? null,
            priority: 'normal',
          });
      }
      for (const row of store.db
        .prepare(
          "SELECT o.botId,o.introChatId,o.editorChatId FROM bot_onboarding o JOIN bots b ON b.id=o.botId WHERE o.status='paused'",
        )
        .all() as { botId: string; introChatId: string | null; editorChatId: string | null }[]) {
        const chatId = row.editorChatId || row.introChatId;
        if (chatId) {
          const setupView = interactions.setup(row.botId);
          pending.push({
            id: row.botId,
            chatId,
            kind: 'input',
            target: `setup-${row.botId}`,
            body: formatNotificationBody(setupView?.question?.question) ?? null,
          });
        }
      }
      for (const row of skillProposals.pending()) {
        const detail = store.db
          .prepare('SELECT payload,expiresAt FROM skill_proposals WHERE id=?')
          .get(row.id) as { payload: string; expiresAt: number } | undefined;
        let body: string | null = null;
        if (detail?.payload) {
          try {
            const parsed = JSON.parse(detail.payload) as { name?: string; description?: string };
            body =
              formatNotificationBody(
                parsed.name && parsed.description
                  ? `Skill draft “${parsed.name}”: ${parsed.description}`
                  : parsed.name
                    ? `Skill draft: ${parsed.name}`
                    : parsed.description,
              ) ?? null;
          } catch {}
        }
        pending.push({
          id: row.id,
          chatId: row.chatId,
          kind: 'input',
          target: `skill-${row.id}`,
          at: row.at,
          body,
          expiresAt: detail?.expiresAt && detail.expiresAt > 0 ? detail.expiresAt : null,
          priority: 'passive',
        });
      }
      for (const row of constraints.proposals()) {
        const chat = ownChatOf(row.botId, row.account);
        if (chat) {
          const detail = store.db.prepare('SELECT text FROM constraints WHERE id=?').get(row.id) as
            | { text: string }
            | undefined;
          pending.push({
            id: row.id,
            chatId: chat.id,
            kind: 'input',
            target: `constraint-${row.id}`,
            at: row.created,
            body: formatNotificationBody(detail?.text) ?? null,
            priority: 'passive',
          });
        }
      }
      for (const row of late.automation.proposals()) {
        const occurrences = late.automation.preview(row.spec);
        if (occurrences.length)
          pending.push({
            id: row.id,
            chatId: row.chatId,
            kind: 'input',
            target: `schedule-${row.id}`,
            body: formatNotificationBody(row.prompt) ?? null,
            expiresAt:
              occurrences.length === 1 && Number.isFinite(occurrences[0])
                ? (occurrences[0] ?? null)
                : null,
          });
      }
      for (const row of late.automation.changeProposals(null, { pending: true })) {
        const summary =
          (row as { summary?: string; reason?: string }).summary ??
          (row as { reason?: string }).reason ??
          'Review a proposed schedule change';
        pending.push({
          id: row.id,
          chatId: row.chatId,
          kind: 'input',
          target: `schedule-change-${row.id}`,
          at: row.created,
          body: formatNotificationBody(summary) ?? null,
          priority: 'passive',
        });
      }
      for (const row of appConnections.reconnects.open())
        pending.push({
          id: row.id,
          chatId: row.chatId,
          kind: 'input',
          target: `reconnect-${row.id}`,
          at: row.created,
          body: formatNotificationBody(`Reconnect ${row.title}`) ?? null,
        });
      for (const row of store.db
        .prepare(
          "SELECT id,chatId,status,updated AS at FROM execution_jobs WHERE status='needs_review'",
        )
        .all() as { id: string; chatId: string; status: string; at: number }[])
        pending.push({ ...row, kind: 'failure', target: `job-${row.id}` });
      for (const row of groups.openEscalations()) {
        const group = store.db.prepare('SELECT name FROM groups WHERE id=?').get(row.groupId) as
          | { name: string }
          | undefined;
        const msg = store.db
          .prepare(
            "SELECT body FROM group_messages WHERE groupId=? AND author=? AND kind='bot' ORDER BY id DESC LIMIT 1",
          )
          .get(row.groupId, row.botId) as { body: string } | undefined;
        pending.push({
          id: row.id,
          chatId: row.chatId,
          kind: 'escalation',
          target: `escalation-${row.id}`,
          at: row.created,
          groupId: row.groupId,
          reply: row.replyId,
          body: formatNotificationBody(msg?.body) ?? null,
          subtitle: formatNotificationSubtitle(group?.name) ?? null,
          priority: 'normal',
        });
      }
      return pending.map((item) => {
        const delivery =
          scheduleRuns.forTask(item.chatId)?.deliveryChatId ??
          wakeDeskOf(store.db, item.chatId) ??
          heartbeatDeskOf(store.db, item.chatId);
        return delivery ? { ...item, chatId: delivery } : item;
      });
    },
  });
  late.attention = attention;
  live.after(execution, 'event', ([jobId]) => live.jobChanged(jobId));
  live.after(execution, 'receive', () => live.touch());
  live.after(execution, 'revoke', () => live.touch());
  live.after(execution, 'attach', ([, socket]) => {
    live.touch();
    socket.once?.('close', () => live.touch());
  });
  live.after(late.dream, 'launch', ([id]) => {
    live.touch();
    late.dream.active.get(id)?.promise.then(
      () => live.touch(),
      () => live.touch(),
    );
  });
  return { quietRules, attention };
}
