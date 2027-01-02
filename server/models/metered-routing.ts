import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import type { AssistantMessageEvent, Context } from '@earendil-works/pi-ai';
import type { CostMeta } from '../spend/index.ts';
import {
  classifyModelFailure,
  isProviderExhausted,
  resetAfterMs,
  MAX_ATTEMPTS,
  MAX_TRIES,
  FALLBACK_SETTING,
} from './model-fallback.ts';
import { routeName } from './model-identity.ts';
import { reasonOf } from './model-route-reasons.ts';
import type { ModelCallOptions, ModelRef, PiModel, ModelResponse } from './model-ref.ts';
import type {
  Requester,
  CostOwner,
  Begun,
  Forwarded,
  FailedRoute,
  FallbackRouting,
  RouteCheck,
  AttemptLedger,
} from './metered-types.ts';
type RoutingDependencies = {
  fallback: FallbackRouting | null;
  start: (
    who: Requester | null | undefined,
    model: PiModel,
    context: Context,
    rest: ModelCallOptions,
  ) => Begun;
  started: (who: Requester | null | undefined, model: PiModel, kind: string) => void;
  record: (
    who: CostOwner | null | undefined,
    begun: Begun,
    message: ModelResponse | undefined,
    kind: string,
    extra?: CostMeta | null,
  ) => void;
};
function hasActionableContent(
  message: { content?: ReadonlyArray<{ type: string; text?: string }> } | undefined,
): boolean {
  if (!message || !Array.isArray(message.content)) return false;
  return message.content.some(
    (part) => (part.type === 'text' && Boolean(part.text?.trim())) || part.type === 'toolCall',
  );
}

function isEmptyLengthMessage(message: ModelResponse | undefined): boolean {
  return message?.stopReason === 'length' && !hasActionableContent(message);
}

function emptyLengthError(message: ModelResponse): ModelResponse {
  return {
    ...message,
    stopReason: 'error',
    errorMessage: 'Prompt is too long: maximum context length exceeded before producing a reply.',
  };
}

export function createMeteredRouting({ fallback, start, started, record }: RoutingDependencies) {
  return function routed(
    who: Requester,
    model: PiModel,
    context: Context,
    rest: ModelCallOptions,
    kind: string,
    {
      ledger = fallback!.ledger,
      neverSent,
    }: { ledger?: AttemptLedger; neverSent?: ModelCallOptions['neverSent'] } = {},
  ) {
    let onNeverSent = neverSent;
    const outer = new AssistantMessageEventStream();
    const changed = who.runId ? () => fallback!.changed(who.chatId) : () => {};
    const key = (ref: ModelRef) => `${ref.provider}\u0000${ref.model}`;
    const name = (ref: ModelRef) => fallback!.name(who.account, ref);
    const finish = (message: ModelResponse) => {
      const report = onNeverSent;
      onNeverSent = undefined;
      report?.();
      outer.push({ type: 'error', reason: 'error', error: message });
      outer.end(message);
    };
    const errorOf = (ref: ModelRef, text: string): ModelResponse => ({
      role: 'assistant',
      content: [],
      api: model.api,
      provider: ref.provider,
      model: ref.model,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'error',
      errorMessage: text,
      timestamp: Date.now(),
    });

    const primary = { provider: model.provider, model: model.id };
    const sameModel = new Set([key(primary)]);
    const label = (ref: ModelRef) =>
      sameModel.has(key(ref)) && ref.provider !== primary.provider
        ? `${name(primary)} via ${fallback!.route?.(who.account, ref.provider) ?? routeName(ref.provider)}`
        : name(ref);

    async function pump() {
      const chain = fallback!.chain(who.account);
      const history = ledger.attempts(who.runId);
      const failed = new Set(history.filter((row) => row.outcome !== 'answered').map(key));
      const answered = history.findLast(
        (row) => row.outcome === 'answered' && !failed.has(key(row)),
      );
      const order: ModelRef[] = [];
      const add = (ref: ModelRef | null | undefined) => {
        if (ref && !failed.has(key(ref)) && !order.some((o) => key(o) === key(ref)))
          order.push({ provider: ref.provider, model: ref.model });
      };
      add(answered);
      add(primary);
      let routes = null as ModelRef[] | null,
        expanded = false;
      const loadRoutes = async () => {
        if (!routes) {
          try {
            routes = fallback!.routes ? await fallback!.routes(who.account, primary) : [];
          } catch {
            routes = [];
          }
          for (const ref of routes) sameModel.add(key(ref));
        }
        return routes;
      };
      const expand = async () => {
        if (expanded) return;
        expanded = true;
        for (const ref of await loadRoutes()) add(ref);
        for (const ref of chain) add(ref);
      };
      let engaged = chain.length > 0 || history.length > 0;
      const engage = async () => (engaged ||= (await loadRoutes()).length > 0);
      if (history.length) await expand();
      const tried = new Set(history.filter((row) => row.outcome !== 'skipped').map(key));
      const exhaustedProviders = new Map<string, string>();
      function otherCanStart(ref: ModelRef): boolean {
        return [primary, ...(routes ?? []), ...chain].some(
          (other) =>
            key(other) !== key(ref) &&
            !exhaustedProviders.has(other.provider) &&
            !failed.has(key(other)) &&
            !tried.has(key(other)) &&
            !held(fallback!.resolve(who.account, other, context), other).skip,
        );
      }
      const modelOf = (k: string) => (sameModel.has(k) ? key(primary) : k);
      const failures: FailedRoute[] = history
        .filter((row) => row.outcome !== 'answered' && row.failure !== 'attempt_limit')
        .map((row) => ({ ref: row, reason: reasonOf(row.failure) }));
      const before = failures.length;
      let lastMessage: ModelResponse | null = null;
      for (let i = 0; ; i++) {
        if (i >= order.length) {
          if (expanded) break;
          await expand();
          if (i >= order.length) break;
        }
        const ref = order[i]!;
        if (rest.signal?.aborted) return finishAborted(lastMessage ?? errorOf(ref, 'Stopped.'));
        const exhaustedKind = exhaustedProviders.get(ref.provider);
        if (exhaustedKind) {
          if (engaged)
            ledger.record(who.runId, { ...ref, outcome: 'skipped', failure: exhaustedKind });
          continue;
        }
        if (!tried.has(key(ref))) {
          const models = new Set([...tried].map(modelOf));
          if (
            (!models.has(modelOf(key(ref))) && models.size >= MAX_ATTEMPTS) ||
            tried.size >= MAX_TRIES
          ) {
            if (engaged)
              ledger.record(who.runId, { ...ref, outcome: 'skipped', failure: 'attempt_limit' });
            break;
          }
        }
        let candidate: PiModel | null = key(ref) === key(primary) ? model : null;
        if (candidate) {
          const cannotStart = (check: RouteCheck) =>
            check.skip === 'no_key' || check.skip === 'not_offered' || check.skip === 'quota';
          let check = held(fallback!.resolve(who.account, ref, context), ref);
          if (cannotStart(check) && (await loadRoutes()).length)
            check = held(fallback!.resolve(who.account, ref, context), ref);
          if (check.skip === 'quota' && !otherCanStart(ref))
            check = fallback!.resolve(who.account, ref, context);
          if (cannotStart(check) && (routes?.length || chain.length)) {
            engaged = true;
            ledger.record(who.runId, { ...ref, outcome: 'skipped', failure: check.skip });
            failures.push({ ref, reason: reasonOf(check.skip) });
            continue;
          }
        }
        if (!candidate) {
          let resolved = held(fallback!.resolve(who.account, ref, context), ref);
          if (resolved.skip === 'quota' && !otherCanStart(ref))
            resolved = fallback!.resolve(who.account, ref, context);
          if (resolved.skip) {
            ledger.record(who.runId, { ...ref, outcome: 'skipped', failure: resolved.skip });
            failures.push({ ref, reason: reasonOf(resolved.skip) });
            continue;
          }
          candidate = resolved.model;
        }
        let begun: Begun;
        try {
          begun = start(who, candidate, context, rest);
          onNeverSent = undefined;
        } catch (error) {
          const message = errorOf(ref, error instanceof Error ? error.message : String(error));
          const failure = classifyModelFailure(message);
          if (isProviderExhausted(message, failure))
            exhaustedProviders.set(ref.provider, failure.kind);
          if (!failure.nextModel || !(await engage())) return finish(message);
          ledger.record(who.runId, { ...ref, outcome: 'skipped', failure: failure.kind });
          failures.push({ ref, reason: failure.reason });
          continue;
        }
        tried.add(key(ref));
        started(who, begun.model, kind);
        try {
          const result = await forward(begun.stream);
          if (result.forwarded) {
            if (
              result.message?.stopReason === 'error' ||
              result.message?.stopReason === 'aborted'
            ) {
              const failure = classifyModelFailure(result.message).kind;
              if (failure === 'quota') limited(ref, result.message);
              const counted = result.message.stopReason === 'error' && (await engage());
              if (counted) ledger.record(who.runId, { ...ref, outcome: 'failed', failure });
              record(
                who,
                begun,
                result.message,
                kind,
                engaged
                  ? {
                      outcome: result.message.stopReason === 'error' ? 'failed' : 'stopped',
                      failure,
                    }
                  : null,
              );
            } else {
              fallback!.answered?.(who.account, ref);
              const last = ledger.attempts(who.runId).at(-1);
              const record_ =
                engaged &&
                (failures.length > 0 || key(ref) !== key(primary) || history.length > 0) &&
                !(last && last.outcome === 'answered' && key(last) === key(ref));
              const seq = record_
                ? ledger.record(who.runId, { ...ref, outcome: 'answered' })
                : null;
              record(
                who,
                begun,
                result.message,
                kind,
                seq
                  ? {
                      outcome: 'answered',
                      attempt: seq,
                      fallback: !sameModel.has(key(ref)),
                      ...(sameModel.has(key(ref)) && key(ref) !== key(primary)
                        ? { route: ref.provider }
                        : {}),
                    }
                  : null,
              );
            }
            if (failures.length > before) changed();
            return;
          }
          const failure = classifyModelFailure(result.message);
          if (failure.kind === 'quota') limited(ref, result.message);
          if (isProviderExhausted(result.message, failure))
            exhaustedProviders.set(ref.provider, failure.kind);
          lastMessage = result.message;
          if (!(await engage())) {
            record(who, begun, result.message, kind, null);
            return finish(withPointer(result.message, [{ ref, reason: failure.reason }], false));
          }
          const seq = ledger.record(who.runId, {
            ...ref,
            outcome: 'failed',
            failure: failure.kind,
          });
          record(who, begun, result.message, kind, {
            outcome: 'failed',
            failure: failure.kind,
            attempt: seq,
          });
          failures.push({ ref, reason: failure.reason });
          changed();
        } finally {
          begun.hold?.finish();
        }
      }
      if (rest.signal?.aborted) return finishAborted(lastMessage ?? errorOf(primary, 'Stopped.'));
      return finish(withPointer(lastMessage ?? errorOf(primary, ''), failures, chain.length > 0));
    }

    function held(check: RouteCheck, ref: ModelRef): RouteCheck {
      return !check.skip && fallback!.limitedUntil?.(who.account, ref) ? { skip: 'quota' } : check;
    }
    function limited(ref: ModelRef, message: ModelResponse | undefined): void {
      fallback!.limit?.(who.account, ref, resetAfterMs(message?.errorMessage));
    }
    function finishAborted(message: ModelResponse): void {
      const { errorMessage: _drop, ...rest_ } = message;
      finish({ ...rest_, stopReason: 'aborted' });
    }
    function withPointer(
      message: ModelResponse,
      failures: FailedRoute[],
      hadChain: boolean,
    ): ModelResponse {
      const tried = failures.map((f) => `${label(f.ref)} (${f.reason})`).join(', ');
      const advice = hadChain
        ? `No other model in your list could answer. Change the list in ${FALLBACK_SETTING}.`
        : `No model to try next: add one in ${FALLBACK_SETTING}.`;
      const detail = message.errorMessage ? ` Provider said: ${message.errorMessage}` : '';
      const what =
        failures.length > 1
          ? `Tried ${tried}.`
          : failures.length
            ? `${label(failures[0]!.ref)} failed (${failures[0]!.reason}).`
            : `${name({ provider: message.provider, model: message.model })} failed.`;
      return { ...message, errorMessage: `${what} ${advice}${detail}` };
    }
    async function forward(inner: Begun['stream']): Promise<Forwarded> {
      const held: AssistantMessageEvent[] = [];
      let flowing = false,
        message: ModelResponse | undefined;
      for await (const event of inner) {
        if (!flowing && event.type === 'error') {
          message = event.error;
          if (classifyModelFailure(message).nextModel && !rest.signal?.aborted)
            return { forwarded: false, message };
        }
        if (event.type === 'done' && isEmptyLengthMessage(event.message)) {
          message = emptyLengthError(event.message);
          if (!flowing && !rest.signal?.aborted) return { forwarded: false, message };
          outer.push({ type: 'error', reason: 'error', error: message });
          outer.end(message);
          return { forwarded: true, message };
        }
        const partialActionable = 'partial' in event && hasActionableContent(event.partial);
        if (!flowing && (event.type === 'done' || event.type === 'error' || partialActionable)) {
          flowing = true;
          for (const early of held) outer.push(early);
        }
        if (event.type === 'done') message = event.message;
        else if (event.type === 'error') message = event.error;
        if (flowing) outer.push(event);
        else held.push(event);
      }
      message = (await inner.result().catch(() => message)) ?? message;
      if (isEmptyLengthMessage(message)) {
        message = emptyLengthError(message!);
        if (!flowing && !rest.signal?.aborted) return { forwarded: false, message };
        outer.push({ type: 'error', reason: 'error', error: message });
        outer.end(message);
        return { forwarded: true, message };
      }
      if (!flowing) {
        if (
          message?.stopReason === 'error' &&
          classifyModelFailure(message).nextModel &&
          !rest.signal?.aborted
        )
          return { forwarded: false, message };
        for (const early of held) outer.push(early);
      }
      outer.end(message);
      return { forwarded: true, message };
    }

    void pump().catch((error) =>
      finish(
        errorOf(
          { provider: model.provider, model: model.id },
          error instanceof Error ? error.message : String(error),
        ),
      ),
    );
    return outer;
  };
}
