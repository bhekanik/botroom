import type { Privacy } from '../../access/index.ts';
import type { WhatsAppOwnerInboundEvent, WhatsAppService } from '../../connectors/index.ts';
import type { AttentionItem } from '../../notifications/index.ts';
import type { Store } from '../../store/index.ts';

export type PendingAskKind =
  | 'policy'
  | 'approval'
  | 'schedule'
  | 'schedule-change'
  | 'intent'
  | 'credential'
  | 'setting'
  | 'reconnect'
  | 'chatgpt';

export type PendingWhatsAppAsk = {
  key: string;
  kind: PendingAskKind;
  id: string;
  chatId: string;
  botId: string;
  botName: string;
  body: string;
  options: string[];
  decidable: boolean;
  createdAt: number;
};

type TrackedAsk = {
  kind: PendingAskKind;
  id: string;
  chatId: string;
  botId: string;
  botName: string;
};

export type WhatsAppApprovalsDeps = {
  whatsapp: WhatsAppService;
  store: {
    bots(): ReadonlyArray<{ id: string; name: string }>;
    chat?: (chatId: string) => { id: string; botId: string };
    latestRun?: (
      chatId: string,
    ) => { id: string; rootRunId: string; status: string } | null | undefined;
    log: Store['log'];
  };
  privacy: Pick<Privacy, 'canSeeBot' | 'ownsBot'>;
  attention?: { pending: () => AttentionItem[] };
  policy?: {
    card: (id: string) => { id: string; fingerprint: string; status: string } | null;
    decideCard: (
      input: { id: string; fingerprint: string; decision: 'allow' | 'deny' },
      account?: string,
    ) => unknown;
  };
  execution?: {
    approval: (id: string) => { id: string; fingerprint: string; status: string } | null;
    decideApproval: (input: {
      id: string;
      fingerprint: string;
      decision: 'approve' | 'deny';
    }) => unknown;
  };
  interactions?: {
    question: (id: string) => {
      id: string;
      chatId: string;
      status: string;
      fingerprint: string;
      revision: number;
      step: number;
      questions: Array<{ question: string; options?: Array<string | { label?: string }> }>;
    } | null;
    updateQuestion: (input: {
      id: string;
      chatId: string;
      fingerprint: string;
      expectedRevision: number;
      action: 'answer' | 'cancel';
      answer?: string;
    }) => unknown;
  };
  automation?: {
    decide: (id: string, approved: boolean, account: string) => unknown;
    decideChanges: (input: { id: string; approved: boolean; account: string }) => unknown;
  };
  wakeContinuations?: () => void;
  botUrl: (botId: string) => string | null;
};

const APPROVE_RE = /^(?:approve|approved|allow|yes|y|ok|okay|confirm|go ahead|do it)\.?$/i;
const DENY_RE = /^(?:deny|denied|reject|rejected|no|n|cancel|decline|don't|dont|stop)\.?$/i;
const CANCEL_RE = /^(?:cancel|skip|nevermind|never mind)\.?$/i;
const MAX_TRACKED_ASKS = 500;

function parseAttentionTarget(target: string): { kind: PendingAskKind; id: string } | null {
  const prefixes: Array<[string, PendingAskKind]> = [
    ['policy-', 'policy'],
    ['approval-', 'approval'],
    ['schedule-change-', 'schedule-change'],
    ['schedule-', 'schedule'],
    ['intent-', 'intent'],
    ['credential-', 'credential'],
    ['setting-', 'setting'],
    ['reconnect-', 'reconnect'],
    ['chatgpt-', 'chatgpt'],
  ];
  for (const [prefix, kind] of prefixes) {
    if (target.startsWith(prefix)) {
      const id = target.slice(prefix.length);
      if (id) return { kind, id };
    }
  }
  return null;
}

export function formatPendingAsk(ask: PendingWhatsAppAsk, chatUrl: string | null): string {
  if (ask.kind === 'policy') {
    return [
      `*Approval needed:* ${ask.body}`,
      'Reply *approve* or *deny* (or swipe-reply to this message).',
    ].join('\n');
  }
  if (ask.kind === 'approval') {
    return [
      `*Computer approval needed:* ${ask.body}`,
      'Reply *approve* or *deny* (or swipe-reply to this message).',
    ].join('\n');
  }
  if (ask.kind === 'schedule' || ask.kind === 'schedule-change') {
    return [
      `*Schedule confirmation:* ${ask.body}`,
      'Reply *approve* or *deny* (or swipe-reply to this message).',
    ].join('\n');
  }
  if (ask.kind === 'intent') {
    const lines = [`*Question:* ${ask.body}`];
    if (ask.options.length) {
      lines.push('');
      ask.options.forEach((opt, index) => lines.push(`${index + 1}. ${opt}`));
      lines.push('');
      lines.push('Reply with a number, your answer, or *cancel*.');
    } else {
      lines.push('Swipe-reply with your answer, or reply *cancel*.');
    }
    return lines.join('\n');
  }
  return chatUrl
    ? `*Action needed in Botroom:* ${ask.body}\nOpen ${ask.botName} in Botroom to complete this securely: ${chatUrl}`
    : `*Action needed in Botroom:* ${ask.body}\nOpen Botroom to complete this securely.`;
}

export class WhatsAppApprovalBridge {
  private readonly sentByMessageId = new Map<string, TrackedAsk>();
  private readonly notifiedKeys = new Set<string>();
  private readonly deps: WhatsAppApprovalsDeps;

  constructor(deps: WhatsAppApprovalsDeps) {
    this.deps = deps;
  }

  listPending(account: string, chatId?: string): PendingWhatsAppAsk[] {
    if (!this.deps.attention || !this.deps.store.chat) return [];
    const botsById = new Map(this.deps.store.bots().map((bot) => [bot.id, bot]));
    const items: PendingWhatsAppAsk[] = [];
    for (const raw of this.deps.attention.pending()) {
      if (chatId && raw.chatId !== chatId) continue;
      const parsed = parseAttentionTarget(raw.target);
      if (!parsed) continue;
      let chat: { id: string; botId: string };
      try {
        chat = this.deps.store.chat(raw.chatId);
      } catch {
        continue;
      }
      if (
        !this.deps.privacy.canSeeBot(account, chat.botId) ||
        !this.deps.privacy.ownsBot(account, chat.botId)
      ) {
        continue;
      }
      const bot = botsById.get(chat.botId);
      if (!bot) continue;
      const decidable =
        parsed.kind === 'policy' ||
        parsed.kind === 'approval' ||
        parsed.kind === 'schedule' ||
        parsed.kind === 'schedule-change' ||
        parsed.kind === 'intent';
      const body =
        (raw.body ?? '').trim() ||
        (typeof raw.crossing === 'string' ? raw.crossing.trim() : '') ||
        (parsed.kind === 'approval' ? 'Review a computer action' : 'Review pending request');
      const options = Array.isArray(raw.options)
        ? raw.options.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : [];
      items.push({
        key: `${parsed.kind}:${parsed.id}`,
        kind: parsed.kind,
        id: parsed.id,
        chatId: raw.chatId,
        botId: bot.id,
        botName: bot.name,
        body,
        options,
        decidable,
        createdAt: raw.at ?? 0,
      });
    }
    return items.sort((a, b) => b.createdAt - a.createdAt);
  }

  async surfaceNewAsks(
    account: string,
    chatId: string,
    existingKeys: ReadonlySet<string>,
  ): Promise<PendingWhatsAppAsk[]> {
    const current = this.listPending(account, chatId);
    const fresh = current.filter(
      (ask) => !existingKeys.has(ask.key) && !this.notifiedKeys.has(ask.key),
    );
    for (const ask of fresh) {
      this.notifiedKeys.add(ask.key);
      const chatUrl = this.deps.botUrl(ask.botId);
      const receipt = await this.deps.whatsapp.sendToOwner(account, {
        message: formatPendingAsk(ask, chatUrl),
        botId: ask.botId,
        botName: ask.botName,
        chatId: ask.chatId,
        runId: `wa-ask-${ask.kind}-${ask.id}`,
        includeLink: false,
        priority: 'reply',
      });
      for (const waId of receipt.messageIds) {
        this.rememberSentAsk(waId, ask);
      }
    }
    return fresh;
  }

  async tryHandleReply(
    event: WhatsAppOwnerInboundEvent,
    options: {
      routedChatId?: string;
      onContinued?: (input: {
        account: string;
        chatId: string;
        botId: string;
        botName: string;
        priorRunId: string | null;
      }) => void;
    } = {},
  ): Promise<boolean> {
    const text = event.text.trim();
    if (!text) return false;

    const quotedTracked = event.quotedMessageId
      ? (this.sentByMessageId.get(event.quotedMessageId) ?? null)
      : null;

    const pendingAll = this.listPending(event.account);
    const decidableAll = pendingAll.filter((ask) => ask.decidable);
    if (!decidableAll.length) return false;

    let target: PendingWhatsAppAsk | null = null;
    if (quotedTracked) {
      target =
        decidableAll.find(
          (ask) => ask.kind === quotedTracked.kind && ask.id === quotedTracked.id,
        ) ?? null;
    }

    const isBinaryDecision = APPROVE_RE.test(text) || DENY_RE.test(text);
    const isCancel = CANCEL_RE.test(text);
    const isOptionNumber = /^[1-9]\d*$/.test(text);

    if (!target) {
      const scoped = options.routedChatId
        ? decidableAll.filter((ask) => ask.chatId === options.routedChatId)
        : [];
      const candidates = scoped.length ? scoped : decidableAll;
      if (candidates.length === 1) {
        const only = candidates[0]!;
        if (only.kind === 'intent') {
          if (isCancel || (isOptionNumber && Number(text) <= only.options.length)) {
            target = only;
          }
        } else if (isBinaryDecision) {
          target = only;
        }
      } else if (candidates.length > 1 && isBinaryDecision) {
        const lines = [
          'You have more than one pending approval. Swipe-reply to the one you mean, or send */pending* to see them:',
          ...candidates.slice(0, 5).map((ask, idx) => `${idx + 1}. [${ask.botName}] ${ask.body}`),
        ];
        await this.deps.whatsapp.sendToOwner(event.account, {
          message: lines.join('\n'),
          priority: 'reply',
          includeLink: false,
        });
        return true;
      }
    }

    if (!target) return false;

    const priorRunId = this.deps.store.latestRun?.(target.chatId)?.id ?? null;

    try {
      let continued = false;
      let confirmation = '';
      if (target.kind === 'intent') {
        const question = this.deps.interactions?.question(target.id);
        if (!question || question.status !== 'pending') {
          await this.deps.whatsapp.sendToOwner(event.account, {
            message: 'That question is no longer pending.',
            botId: target.botId,
            botName: target.botName,
            priority: 'reply',
            includeLink: false,
          });
          return true;
        }
        if (isCancel) {
          this.deps.interactions!.updateQuestion({
            id: question.id,
            chatId: question.chatId,
            fingerprint: question.fingerprint,
            expectedRevision: question.revision,
            action: 'cancel',
          });
          confirmation = 'Question cancelled.';
        } else {
          let answer = text;
          if (isOptionNumber) {
            const idx = Number(text) - 1;
            if (idx >= 0 && idx < target.options.length) {
              answer = target.options[idx]!;
            }
          }
          this.deps.interactions!.updateQuestion({
            id: question.id,
            chatId: question.chatId,
            fingerprint: question.fingerprint,
            expectedRevision: question.revision,
            action: 'answer',
            answer,
          });
          continued = true;
          confirmation = `Answered “${answer}”. Continuing now...`;
        }
      } else {
        if (!isBinaryDecision) return false;
        const approved = APPROVE_RE.test(text);
        if (target.kind === 'policy') {
          const card = this.deps.policy?.card(target.id);
          if (!card || card.status !== 'pending') {
            await this.deps.whatsapp.sendToOwner(event.account, {
              message: 'That approval is no longer pending.',
              botId: target.botId,
              botName: target.botName,
              priority: 'reply',
              includeLink: false,
            });
            return true;
          }
          this.deps.policy!.decideCard(
            { id: card.id, fingerprint: card.fingerprint, decision: approved ? 'allow' : 'deny' },
            event.account,
          );
        } else if (target.kind === 'approval') {
          const approval = this.deps.execution?.approval(target.id);
          if (!approval || approval.status !== 'pending') {
            await this.deps.whatsapp.sendToOwner(event.account, {
              message: 'That computer approval is no longer pending.',
              botId: target.botId,
              botName: target.botName,
              priority: 'reply',
              includeLink: false,
            });
            return true;
          }
          this.deps.execution!.decideApproval({
            id: approval.id,
            fingerprint: approval.fingerprint,
            decision: approved ? 'approve' : 'deny',
          });
        } else if (target.kind === 'schedule') {
          this.deps.automation?.decide(target.id, approved, event.account);
        } else if (target.kind === 'schedule-change') {
          this.deps.automation?.decideChanges({
            id: target.id,
            approved,
            account: event.account,
          });
        }
        continued = approved && (target.kind === 'policy' || target.kind === 'approval');
        confirmation = approved
          ? continued
            ? 'Approved. Continuing now...'
            : 'Approved.'
          : 'Denied.';
      }

      this.notifiedKeys.delete(target.key);
      this.deps.wakeContinuations?.();
      await this.deps.whatsapp.sendToOwner(event.account, {
        message: confirmation,
        botId: target.botId,
        botName: target.botName,
        chatId: target.chatId,
        runId: `wa-decision-${target.kind}-${target.id}`,
        priority: 'ack',
        includeLink: false,
      });
      if (continued) {
        options.onContinued?.({
          account: event.account,
          chatId: target.chatId,
          botId: target.botId,
          botName: target.botName,
          priorRunId,
        });
      }
      return true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.deps.store.log(target.chatId, 'whatsapp', `WhatsApp card decision failed: ${detail}`);
      await this.deps.whatsapp.sendToOwner(event.account, {
        message: `Could not apply that decision: ${detail}`,
        botId: target.botId,
        botName: target.botName,
        chatId: target.chatId,
        chatUrl: this.deps.botUrl(target.botId),
        includeLink: true,
        priority: 'reply',
      });
      return true;
    }
  }

  private rememberSentAsk(waMessageId: string, ask: PendingWhatsAppAsk): void {
    this.sentByMessageId.set(waMessageId, {
      kind: ask.kind,
      id: ask.id,
      chatId: ask.chatId,
      botId: ask.botId,
      botName: ask.botName,
    });
    if (this.sentByMessageId.size > MAX_TRACKED_ASKS) {
      const oldest = this.sentByMessageId.keys().next().value;
      if (oldest) this.sentByMessageId.delete(oldest);
    }
  }
}
