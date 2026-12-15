import { toolCrossing, toolEffect, TOOL_SINKS } from '../../policy/index.ts';
import { COMPOSIO_HOST } from '../../connectors/index.ts';
import { normalizeSource } from './arrival-source.ts';
import type { Policy } from '../../policy/index.ts';
import type { ArrivalReaders, ArrivalTarget } from './arrival-readers.ts';
import type { ArrivalSource, ArrivalWatchSpec } from './arrival-source.ts';
import type { Store } from '../../store/index.ts';
import type { StandingReady } from './standing-ready.ts';
import type { WatchSources } from './watch-sources.ts';

type AccessDeps = {
  store: Pick<Store, 'chat'>;
  privacy: {
    chatAudience(chatId: string): Set<string>;
    isGroupChat(chatId: string): boolean;
    canSendIn(account: string, chatId: string): boolean;
  };
  policy: Pick<Policy, 'decide' | 'decideCrossing' | 'recordCrossing'>;
  readers: ArrivalReaders;
  standingReady: StandingReady;
  sources: Pick<WatchSources, 'forItem'>;
  item: (chatId: string, account: string, itemId: string) => void;
  registry?: typeof TOOL_SINKS;
};

const BLOCKED =
  'Current policy blocks this watch. It reads a service that is not an account you connected, and no permission covers it. Give that permission first, then ask again.';

export function createArrivalAccess({
  store,
  privacy,
  policy,
  readers,
  standingReady,
  sources,
  item,
  registry = TOOL_SINKS,
}: AccessDeps) {
  const subjectOf = (chatId: string, account: string, botId: string) => ({
    chatId,
    requester: account,
    botId,
    labels: JSON.stringify({ integrity: 'untrusted', confidentiality: 'private' }),
    unattended: 1,
  });

  function readDecision(chatId: string, account: string, botId: string, name: string) {
    const crossing = toolCrossing(name, {});
    if (!crossing) return null;
    return {
      crossing,
      decision: policy.decideCrossing(
        subjectOf(chatId, account, botId),
        crossing,
        [botId],
        null,
        null,
      ),
    };
  }

  function check(
    chatId: string,
    spec: ArrivalWatchSpec,
    account: string | null | undefined,
    scheduleId?: string,
  ) {
    const source = normalizeSource(spec.source, registry);
    const chat = store.chat(chatId);
    const audience = privacy.chatAudience(chatId);
    if (
      !account ||
      audience.size !== 1 ||
      !audience.has(account) ||
      chat.lineage.length ||
      privacy.isGroupChat(chatId) ||
      !privacy.canSendIn(account, chatId)
    )
      throw new Error('Start watches only in your own private conversation.');
    if (spec.workItemId) {
      item(chatId, account, spec.workItemId);
      const other = sources.forItem(spec.workItemId);
      if (other && other.watchId !== scheduleId)
        throw new Error('This item already has a watch. An item has one watch.');
    }
    const reader = readers[source.tool];
    if (!reader) throw new Error(`${source.tool} cannot be watched yet. Nothing was set up.`);
    const label = reader.bind(account, source.args, { chatId, botId: chat.botId });
    if (label !== spec.label) throw new Error('The account changed. Review a new watch.');
    const floor = reader.floor?.(account, source.args, { chatId, botId: chat.botId });
    if (floor !== undefined && spec.everyMinutes < floor)
      throw new Error(`This watch checks every ${floor} minutes at the fastest.`);
    for (const name of registry[source.tool]!.watchable!.reads) {
      if (policy.decide(toolEffect(name, {}), [chat.botId]).decision !== 'allow')
        throw new Error('Current policy blocks this watch.');
      const read = readDecision(chatId, account, chat.botId, name);
      if (read && read.decision.decision !== 'allow') throw new Error(BLOCKED);
    }
    if (spec.standing?.length)
      standingReady(account, source, spec.standing, { chatId, botId: chat.botId });
    return { label };
  }

  function label(chatId: string, botId: string, account: string, source: ArrivalSource): string {
    const reader = readers[source.tool];
    if (!reader) throw new Error(`${source.tool} cannot be watched yet. Nothing was set up.`);
    return reader.bind(account, source.args, { chatId, botId });
  }

  function authorize(target: ArrivalTarget) {
    return (_connectionId: string, dispatch = false) => {
      const name = registry[target.tool]!.watchable!.reads[0]!;
      const result = readDecision(target.chatId, target.account, target.botId, name);
      if (!result) return;
      if (result.decision.decision !== 'allow') throw new Error(BLOCKED);
      if (dispatch && result.decision.capabilityId) {
        const refusal = policy.recordCrossing(
          subjectOf(target.chatId, target.account, target.botId),
          { ...result.crossing, host: COMPOSIO_HOST },
          result.decision,
        );
        if (refusal) throw new Error(refusal);
      }
    };
  }

  return { check, label, authorize };
}

export type ArrivalAccess = ReturnType<typeof createArrivalAccess>;
