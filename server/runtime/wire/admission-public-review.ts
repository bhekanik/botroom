import { publicBrief, reviewPublicBrief } from '../../tools/index.ts';
import { OPENROUTER } from '../../models/index.ts';
import type { RunRow, ChatRow, BotRow } from '../../store/index.ts';
import type { ModelRef } from '../../models/index.ts';
import type { Late } from './late.ts';
import type { AdmissionInput } from './admission-options.ts';

type Extra = {
  humanTurn(chat: Pick<ChatRow, 'id' | 'parentId'>): boolean;
  savedInput(id: string, run: Pick<RunRow, 'id' | 'requestId'>): Promise<string | null>;
};

export function wirePublicReview(before: AdmissionInput, late: Late, extra: Extra) {
  const {
    store,
    policy,
    privacy,
    accountOf,
    preferences,
    attachments,
    cloud,
    openrouter,
    modelFallback,
    fallback,
    routesFor,
    metered,
    contextScope,
    publicResearch,
    steering,
    stopEpochs,
    conversation,
  } = before;
  const { humanTurn, savedInput } = extra;
  async function resolveReviewModel(
    account: string,
    chat: Pick<ChatRow, 'id'>,
    run: Pick<RunRow, 'id' | 'rootRunId'>,
    assertCurrent: () => void,
  ) {
    const answered = modelFallback.attempts(run.id).findLast((row) => row.outcome === 'answered');
    const receipt =
      (store.db.prepare('SELECT provider,model FROM input_receipts WHERE runId=?').get(run.id) as
        | ModelRef
        | undefined) ??
      (run.rootRunId !== run.id
        ? (store.db
            .prepare('SELECT provider,model FROM input_receipts WHERE runId=?')
            .get(run.rootRunId) as ModelRef | undefined)
        : undefined);
    const preferred = preferences.chatModel(chat.id).effective;
    const primary = [answered, receipt, preferred].filter((ref): ref is ModelRef => !!ref);
    const tryResolve = (refs: ModelRef[]) => {
      for (const ref of refs) {
        const resolved = fallback.resolve(account, ref, null);
        if (resolved.model) return resolved.model;
      }
      return null;
    };
    const direct = tryResolve(primary);
    if (direct) return direct;
    const base = receipt ?? preferred;
    const routes = base ? await routesFor(account, base).catch(() => []) : [];
    assertCurrent();
    const routed = tryResolve(routes);
    if (routed) return routed;
    const chain = modelFallback.chain(account);
    if (
      chain.some((ref) => ref.provider === OPENROUTER) ||
      primary.some((ref) => ref.provider === OPENROUTER)
    ) {
      await openrouter.catalog(account).catch(() => null);
      assertCurrent();
    }
    return tryResolve([...primary, ...chain]);
  }
  async function checkedPublicResearch(
    args: { brief: string },
    run: RunRow,
    chat: ChatRow,
    bot: Pick<BotRow, 'id'>,
    stopEpoch: number,
    signal: AbortSignal | undefined,
  ) {
    const brief = publicBrief(args);
    const account = accountOf(chat),
      audience = privacy.chatAudience(chat.id);
    if (
      !humanTurn(chat) ||
      audience?.size !== 1 ||
      !audience.has(account) ||
      !privacy.ownsBot(account, bot.id)
    )
      return null;
    if (
      store.db
        .prepare(
          "SELECT 1 FROM policy_cards WHERE chatId=? AND json_extract(payload,'$.tool')='public_research' AND json_extract(payload,'$.rootRunId')=? AND json_extract(payload,'$.args.brief')=?",
        )
        .get(chat.id, run.rootRunId, brief)
    )
      return null;
    const scope = contextScope(chat.id),
      revision = policy.revision,
      steering = attachments.steeringVersion(chat.id, run.id);
    const assertCurrent = () => {
      signal?.throwIfAborted();
      const current = store.run(chat.id);
      if (
        !current ||
        current.id !== run.id ||
        current.rootRunId !== run.rootRunId ||
        current.deadline <= Date.now() ||
        (stopEpochs.get(chat.id) || 0) !== stopEpoch ||
        contextScope(chat.id) !== scope ||
        policy.revision !== revision ||
        attachments.steeringVersion(chat.id, run.id) !== steering ||
        accountOf(chat) !== account ||
        !privacy.ownsBot(account, bot.id) ||
        policy.decide({ action: 'cloud' }, [...chat.lineage, bot.id]).decision !== 'allow'
      )
        throw new Error('The research request stopped or changed during its brief check.');
    };
    const parent = store.db.prepare('SELECT * FROM runs WHERE id=?').get(run.rootRunId) as
      | RunRow
      | undefined;
    const request = parent ? await savedInput(parent.chatId, parent) : null;
    assertCurrent();
    const model = await resolveReviewModel(account, chat, run, assertCurrent);
    let review;
    if (!model) {
      review = {
        decision: 'uncertain' as const,
        reason:
          'The automatic check could not confirm that this brief contains only public research instructions.',
        reviewer: 'unavailable',
      };
    } else {
      try {
        review = await reviewPublicBrief({
          brief,
          request,
          model,
          models: metered.utility(
            {
              account,
              chatId: chat.id,
              botId: bot.id,
              runId: run.id,
              valid: () => {
                assertCurrent();
                return true;
              },
            },
            'conversation',
          ),
          signal: AbortSignal.any([
            ...(signal ? [signal] : []),
            AbortSignal.timeout(Math.max(1, Math.min(15_000, run.deadline - Date.now()))),
          ]),
          assertCurrent,
        });
      } catch {
        assertCurrent();
        review = {
          decision: 'uncertain' as const,
          reason:
            'The automatic check could not confirm that this brief contains only public research instructions.',
          reviewer: 'unavailable',
        };
      }
    }
    assertCurrent();
    return {
      review,
      authorization:
        review.decision === 'public'
          ? publicResearch.authorize(run, account, args.brief, review)
          : null,
    };
  }
  return { resolveReviewModel, checkedPublicResearch };
}
