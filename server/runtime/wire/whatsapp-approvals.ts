import { BOT_POLL } from '../../connectors/index.ts';
import type { WhatsAppOwnerInboundEvent } from '../../connectors/index.ts';
import type { AskContinued, WhatsAppApprovalsDeps } from './whatsapp-approvals-deps.ts';
import {
  APPROVE_REACTION,
  APPROVE_RE,
  CANCEL_RE,
  DENY_REACTION,
  DENY_RE,
  DIRECT_RE,
  formatPendingAsk,
  formatPrivateAsk,
  isPollable,
  parseAttentionTarget,
} from './whatsapp-ask-text.ts';
import type { PendingWhatsAppAsk } from './whatsapp-ask-text.ts';
import { isOffline, plainReason } from './whatsapp-send-errors.ts';

type DecisionOptions = {
  routedChatId?: string;
  spoken?: boolean;
  onContinued?: (input: AskContinued) => void;
};

const EDIT_WINDOW_MS = 14 * 60_000;
const PRIVATE = '#private';
const RETRY_STEP_MS = 3_000;
const RETRY_MAX_MS = 5 * 60_000;

export class WhatsAppApprovalBridge {
  private readonly surfacing = new Set<string>();
  private readonly refused = new Map<string, { chatId: string; tried: number; retryAt: number }>();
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
      const step =
        parsed.kind === 'intent' ? (this.deps.interactions?.question(parsed.id)?.step ?? 0) : 0;
      items.push({
        key: `${parsed.kind}:${parsed.id}${step ? `:${step}` : ''}`,
        kind: parsed.kind,
        id: parsed.id,
        chatId: raw.chatId,
        botId: bot.id,
        botName: bot.name,
        body,
        options,
        decidable,
        createdAt: raw.at ?? raw.proposedAt ?? 0,
      });
    }
    return items.sort((a, b) => b.createdAt - a.createdAt);
  }

  async surfaceNewAsks(
    account: string,
    chatId: string,
    existingKeys: ReadonlySet<string>,
    { since = 0, until = Infinity }: { since?: number; until?: number } = {},
  ): Promise<PendingWhatsAppAsk[]> {
    const { whatsapp } = this.deps;
    const fresh = this.listPending(account, chatId).filter(
      (ask) =>
        ask.createdAt >= since &&
        ask.createdAt <= until &&
        !existingKeys.has(ask.key) &&
        !whatsapp.store.hasAsk(account, ask.key) &&
        !whatsapp.store.hasAsk(account, `${ask.key}${PRIVATE}`),
    );
    for (const ask of fresh.toReversed()) await this.trySend(account, ask);
    return fresh;
  }

  private async trySend(account: string, ask: PendingWhatsAppAsk): Promise<boolean> {
    const key = `${account}:${ask.key}`;
    const refused = this.refused.get(key);
    if (this.surfacing.has(key) || (refused && refused.retryAt > this.now())) return false;
    this.surfacing.add(key);
    try {
      await this.sendAsk(account, ask);
      this.refused.delete(key);
      return true;
    } catch (error) {
      if (isOffline(error)) throw error;
      const tried = (refused?.tried ?? 0) + 1;
      const wait = Math.min(RETRY_MAX_MS, RETRY_STEP_MS * 2 ** (tried - 1));
      this.refused.set(key, { chatId: ask.chatId, tried, retryAt: this.now() + wait });
      this.deps.store.log(
        ask.chatId,
        'whatsapp',
        `WhatsApp did not accept a request card (try ${tried}): ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    } finally {
      this.surfacing.delete(key);
    }
  }

  isRetrying(account: string, chatId: string): boolean {
    return [...this.refused].some(
      ([key, card]) => card.chatId === chatId && key.startsWith(`${account}:`),
    );
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  async resend(account: string, ask: PendingWhatsAppAsk, since: number): Promise<boolean> {
    const { store } = this.deps.whatsapp;
    const shown = store.askShown(account, ask.key) ?? store.askShown(account, ask.key + PRIVATE);
    return (shown && shown.last >= since) || this.trySend(account, ask);
  }

  private isPrivate(account: string, ask: PendingWhatsAppAsk): boolean {
    const { store, whatsapp } = this.deps;
    if (whatsapp.store.hasAsk(account, ask.key + PRIVATE)) return true;
    const raisedBy = store.db
      .prepare(
        'SELECT rootRunId FROM runs WHERE chatId=? AND created<=? ORDER BY created DESC, rowid DESC LIMIT 1',
      )
      .get(ask.chatId, ask.createdAt || Date.now()) as { rootRunId: string } | undefined;
    return [raisedBy, store.latestRun?.(ask.chatId)].some(
      (run) => run && store.readLabels?.(run.rootRunId)?.confidentiality === 'secret',
    );
  }

  private async sendAsk(account: string, ask: PendingWhatsAppAsk): Promise<void> {
    const { whatsapp } = this.deps;
    const target = {
      botId: ask.botId,
      botName: ask.botName,
      chatId: ask.chatId,
      runId: `wa-ask-${ask.kind}-${ask.id}`,
    };
    const hidden = this.isPrivate(account, ask);
    const body = (hidden ? formatPrivateAsk : formatPendingAsk)(ask, this.deps.botUrl(ask.botId));
    const remember = (waMessageId: string, poll: string | null) =>
      whatsapp.store.recordAsk(
        account,
        {
          waMessageId,
          askKey: hidden ? `${ask.key}${PRIVATE}` : ask.key,
          chatId: ask.chatId,
          body,
          poll,
        },
        Date.now(),
      );
    if (!hidden && isPollable(ask)) {
      const poll = await whatsapp
        .sendPollToOwner(account, { question: ask.body, options: ask.options, ...target })
        .catch((error: unknown) => {
          if (isOffline(error)) throw error;
          return null;
        });
      if (poll) {
        remember(poll.id, poll.message);
        return;
      }
    }
    const receipt = await whatsapp.sendToOwner(account, {
      message: body,
      ...target,
      includeLink: false,
      priority: 'reply',
    });
    for (const waMessageId of receipt.messageIds) remember(waMessageId, null);
  }

  async retireDecidedAsks(account: string): Promise<void> {
    const { whatsapp } = this.deps;
    const open = whatsapp.store.openAsks(account);
    if (!open.length && !this.refused.size) return;
    const pending = new Set(this.listPending(account).map((ask) => ask.key));
    for (const key of this.refused.keys())
      if (key.startsWith(`${account}:`) && !pending.has(key.slice(account.length + 1)))
        this.refused.delete(key);
    for (const row of open) {
      if (pending.has(row.askKey.replace(PRIVATE, ''))) continue;
      whatsapp.store.settleAsk(account, row.askKey);
      if (row.poll || !row.body || Date.now() - row.createdAt > EDIT_WINDOW_MS) continue;
      await this.closeAskMessage(account, row.waMessageId, row.body, 'No longer waiting.');
    }
  }

  private async closeAskMessage(
    account: string,
    waMessageId: string,
    body: string,
    outcome: string,
  ): Promise<void> {
    await this.deps.whatsapp
      .editMessage(account, waMessageId, `${body.split('\n')[0]}\n*${outcome}*`)
      .catch(() => {});
  }

  private askOf(account: string, waMessageId: string): PendingWhatsAppAsk | null {
    const row = this.deps.whatsapp.store.ask(account, waMessageId);
    if (!row) return null;
    return (
      this.listPending(account, row.chatId).find(
        (ask) => ask.decidable && ask.key === row.askKey,
      ) ?? null
    );
  }

  isAskMessage(account: string, waMessageId: string): boolean {
    const row = this.deps.whatsapp.store.ask(account, waMessageId);
    return Boolean(row && !row.askKey.startsWith(BOT_POLL));
  }

  async tryReaction(
    account: string,
    waMessageId: string,
    emoji: string,
    onContinued?: (input: AskContinued) => void,
  ): Promise<boolean> {
    const approve = APPROVE_REACTION.test(emoji);
    if (!approve && !DENY_REACTION.test(emoji)) return false;
    const target = this.askOf(account, waMessageId);
    if (!target) return this.explainClosed(account, waMessageId);
    if (target.kind === 'intent') {
      await this.deps.whatsapp.sendToOwner(account, {
        message: 'That one is a question. Tap an option, or swipe-reply with your answer.',
        priority: 'reply',
        includeLink: false,
      });
      return true;
    }
    await this.decide(account, target, { approve }, onContinued);
    return true;
  }

  private async explainClosed(account: string, waMessageId: string): Promise<boolean> {
    const row = this.deps.whatsapp.store.ask(account, waMessageId);
    if (!row || row.askKey.startsWith(BOT_POLL)) return false;
    const key = row.askKey.replace(PRIVATE, '');
    const open = this.listPending(account, row.chatId).find((ask) => ask.key === key);
    const url = open ? this.deps.botUrl(open.botId) : null;
    const where = url ? `Open Botroom to finish it: ${url}` : 'Open Botroom to finish it.';
    const why = row.askKey.endsWith(PRIVATE) ? 'It involves secret information. ' : '';
    await this.deps.whatsapp.sendToOwner(account, {
      message: open
        ? `That one cannot be decided in WhatsApp. ${why}${where}`
        : 'That one is already settled, so nothing changed.',
      priority: 'reply',
      includeLink: false,
    });
    return true;
  }

  async tryVote(
    account: string,
    waMessageId: string,
    options: readonly string[],
    onContinued?: (input: AskContinued) => void,
  ): Promise<boolean> {
    const target = this.askOf(account, waMessageId);
    const answer = options[0];
    if (target?.kind !== 'intent' || !answer || !target.options.includes(answer)) return false;
    await this.decide(account, target, { answer }, onContinued);
    return true;
  }

  async tryHandleReply(
    event: WhatsAppOwnerInboundEvent,
    options: DecisionOptions = {},
  ): Promise<boolean> {
    const text = event.text.trim();
    if (!text || event.forwarded) return false;
    const quoted = event.quotedMessageId ? this.askOf(event.account, event.quotedMessageId) : null;
    const sentAt = event.sentAt ?? Infinity;
    const { store } = this.deps.whatsapp;
    const shown = (ask: PendingWhatsAppAsk) => store.askShown(event.account, ask.key);
    const isLast = (ask: PendingWhatsAppAsk) =>
      (shown(ask)?.last ?? Infinity) <= sentAt && !store.saidAfterAsk(event.account, ask.key);
    const candidates = this.listPending(event.account).filter(
      (ask) => ask.decidable && (shown(ask)?.first ?? Infinity) <= sentAt,
    );
    const isBinary = APPROVE_RE.test(text) || DENY_RE.test(text);
    const optionOf = (ask: PendingWhatsAppAsk): string | null => {
      if (/^[1-9]\d*$/.test(text)) return ask.options[Number(text) - 1] ?? null;
      const said = text.replace(/[.!]$/, '').toLowerCase();
      return ask.options.find((option) => option.toLowerCase() === said) ?? null;
    };

    let target = quoted;
    if (!quoted && event.quotedMessageId)
      return isBinary && this.explainClosed(event.account, event.quotedMessageId);
    if (!target) {
      if (event.late || !candidates.length) return false;
      if (candidates.length === 1) {
        const only = candidates[0]!;
        const current = isLast(only);
        const answers =
          only.kind === 'intent'
            ? current && (CANCEL_RE.test(text) || optionOf(only) !== null)
            : isBinary && (current || DIRECT_RE.test(text));
        if (answers) target = only;
      } else if (isBinary && !options.spoken && (DIRECT_RE.test(text) || candidates.some(isLast))) {
        await this.deps.whatsapp.sendToOwner(event.account, {
          message: [
            'More than one thing is waiting for you. Swipe-reply to the one you mean:',
            ...candidates.slice(0, 5).map((ask) => `- ${ask.botName}: ${ask.body}`),
          ].join('\n'),
          priority: 'reply',
          includeLink: false,
        });
        return true;
      }
    }
    if (!target) return false;
    if (target.kind !== 'intent') {
      if (options.spoken || !isBinary) return false;
      await this.decide(
        event.account,
        target,
        { approve: APPROVE_RE.test(text) },
        options.onContinued,
      );
      return true;
    }
    await this.decide(
      event.account,
      target,
      CANCEL_RE.test(text) ? { cancel: true } : { answer: optionOf(target) ?? text },
      options.onContinued,
    );
    return true;
  }

  private async decide(
    account: string,
    target: PendingWhatsAppAsk,
    decision: { approve?: boolean; answer?: string; cancel?: boolean },
    onContinued?: (input: AskContinued) => void,
  ): Promise<void> {
    const priorRunId = this.deps.store.latestRun?.(target.chatId)?.id ?? null;

    const say = (message: string, link = false) =>
      this.deps.whatsapp.sendToOwner(account, {
        message,
        botId: target.botId,
        botName: target.botName,
        chatId: target.chatId,
        runId: `wa-decision-${target.kind}-${target.id}`,
        chatUrl: link ? this.deps.botUrl(target.botId) : null,
        includeLink: link,
        priority: 'reply',
      });
    try {
      const outcome = this.apply(account, target, decision);
      if (!outcome) {
        await say(
          target.kind === 'intent'
            ? 'That question is no longer waiting for an answer.'
            : 'That approval is no longer waiting for you.',
        );
        return;
      }
      const rows = this.deps.whatsapp.store
        .openAsks(account)
        .filter((row) => row.askKey === target.key);
      this.deps.whatsapp.store.settleAsk(account, target.key);
      this.deps.wakeContinuations?.();
      const editable = rows.filter(
        (row) => row.body && !row.poll && Date.now() - row.createdAt <= EDIT_WINDOW_MS,
      );
      for (const row of editable)
        await this.closeAskMessage(account, row.waMessageId, row.body!, outcome.label);
      if (!editable.length && !rows.some((row) => row.poll))
        await say(`*${outcome.label}:* ${target.body}`).catch(() => {});
      if (outcome.continues)
        onContinued?.({
          account,
          chatId: target.chatId,
          botId: target.botId,
          botName: target.botName,
          priorRunId,
        });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.deps.store.log(target.chatId, 'whatsapp', `WhatsApp card decision failed: ${detail}`);
      await say(
        `Could not apply that decision: ${plainReason(detail) ?? 'Open Botroom and decide it there.'}`,
        true,
      );
    }
  }

  private apply(
    account: string,
    target: PendingWhatsAppAsk,
    {
      approve = false,
      answer,
      cancel = false,
    }: { approve?: boolean; answer?: string; cancel?: boolean },
  ): { label: string; continues: boolean } | null {
    if (target.kind === 'intent') {
      const question = this.deps.interactions?.question(target.id);
      if (!question || question.status !== 'pending') return null;
      this.deps.interactions!.updateQuestion({
        id: question.id,
        chatId: question.chatId,
        fingerprint: question.fingerprint,
        expectedRevision: question.revision,
        ...(cancel ? { action: 'cancel' as const } : { action: 'answer' as const, answer }),
      });
      return cancel
        ? { label: 'Cancelled', continues: false }
        : { label: `Answered: ${answer}`, continues: true };
    }
    if (target.kind === 'policy') {
      const card = this.deps.policy?.card(target.id);
      if (!card || card.status !== 'pending') return null;
      this.deps.policy!.decideCard(
        {
          id: card.id,
          fingerprint: card.fingerprint,
          decision: approve ? 'allow' : 'deny',
        },
        account,
      );
    } else if (target.kind === 'approval') {
      const approval = this.deps.execution?.approval(target.id);
      if (!approval || approval.status !== 'pending') return null;
      this.deps.execution!.decideApproval({
        id: approval.id,
        fingerprint: approval.fingerprint,
        decision: approve ? 'approve' : 'deny',
      });
    } else if (target.kind === 'schedule') {
      this.deps.automation?.decide(target.id, approve, account);
    } else {
      this.deps.automation?.decideChanges({
        id: target.id,
        approved: approve,
        account,
      });
    }
    return {
      label: approve ? 'Approved' : 'Denied',
      continues: approve && (target.kind === 'policy' || target.kind === 'approval'),
    };
  }
}
