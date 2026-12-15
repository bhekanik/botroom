import { createDreamApplication } from './dream.ts';
import type { DreamDependencies } from './dream.ts';
import { createGuards, denied, notFound } from './application-guards.ts';
import type { GuardPrivacy, GuardRuntime } from './application-guards.ts';
import type { ConversationLife } from '../conversation/index.ts';
import type { Dream, DreamAll } from '../memory/index.ts';
import type { EventBus, LiveUpdates } from '../notifications/index.ts';
import type { Store } from '../store/index.ts';
import type { Privacy } from '../access/index.ts';

type DreamRuntime = GuardRuntime & {
  store: Pick<Store, 'chat' | 'db' | 'thread'>;
  conversationLife: Pick<ConversationLife, 'metadata' | 'change'>;
  dream: Pick<Dream, 'start' | 'excludeSource' | 'stop' | 'undo' | 'preview' | 'configure'>;
  dreamAll: Pick<DreamAll, 'start' | 'accountOf' | 'stop' | 'preview' | 'configure'>;
  live: Pick<LiveUpdates, 'touch'>;
  events: Pick<EventBus, 'publish'>;
};
type DreamPrivacy = GuardPrivacy & Pick<Privacy, 'chatAudience' | 'chatOwner'>;
type DreamJobChat = { chatId: string };

export function createDreamApplications({
  runtime,
  privacy,
  assertPrincipal,
}: {
  runtime: DreamRuntime;
  privacy: DreamPrivacy;
  assertPrincipal: DreamDependencies['assertPrincipal'];
}) {
  const { chatOf, ownBot, lineage, sendIn, effect } = createGuards({ runtime, privacy });
  const db = runtime.store.db;

  return createDreamApplication({
    assertPrincipal,
    start: (principal, chatId, requestId) => {
      const chat = chatOf(principal, chatId);
      sendIn(principal, chatId);
      effect('memory', 'remember', lineage(chat));
      if (runtime.conversationLife.metadata(chatId).excluded)
        throw denied('This conversation is excluded from Dreaming.');
      return runtime.dream.start({ chatId, requestId });
    },
    exclude: (principal, chatId, change) => {
      const chat = chatOf(principal, chatId);
      ownBot(principal, chat.botId);
      const audience = privacy.chatAudience(chatId);
      if (
        runtime.store.thread(chatId)?.kind !== 'desk' ||
        audience.size !== 1 ||
        !audience.has(principal.account) ||
        privacy.chatOwner(chatId) !== principal.account
      ) {
        throw denied('Dream exclusion is available in your private bot conversation.');
      }
      const before = runtime.conversationLife.metadata(chatId);
      const { excluded, revision } = runtime.conversationLife.change({
        chatId,
        action: change.excluded ? 'exclude' : 'include',
        expectedRevision: change.expectedRevision,
        actionId: change.actionId,
      });
      if (excluded && !before.excluded) runtime.dream.excludeSource(chatId);
      if (revision !== before.revision) {
        runtime.live.touch();
        runtime.events.publish('chat.updated', { chatId, botId: chat.botId }, { audience });
      }
      return { chatId, excluded, revision };
    },
    stop: (principal, jobId) => {
      const chatId = (
        db.prepare('SELECT chatId FROM dream_jobs WHERE id=?').get(jobId) as
          | DreamJobChat
          | undefined
      )?.chatId;
      if (!chatId || !privacy.canSeeChat(principal.account, chatId)) throw notFound('Dream');
      effect('cancel', undefined, ['owner']);
      return runtime.dream.stop(jobId);
    },
    undo: (principal, jobId) => {
      const chatId = (
        db.prepare('SELECT chatId FROM dream_jobs WHERE id=?').get(jobId) as
          | DreamJobChat
          | undefined
      )?.chatId;
      if (!chatId || !privacy.canSeeChat(principal.account, chatId)) throw notFound('Dream');
      const chat = chatOf(principal, chatId);
      sendIn(principal, chatId);
      effect('memory', 'remember', lineage(chat));
      const undone = runtime.dream.undo(jobId);
      runtime.live.touch();
      return undone;
    },
    preview: (principal, botId, time) => {
      ownBot(principal, botId);
      effect('inspect', undefined, [botId]);
      return runtime.dream.preview(botId, time);
    },
    configure: (principal, botId, change) => {
      ownBot(principal, botId);
      effect('human_decision', undefined, [botId]);
      return runtime.dream.configure({ botId, ...change });
    },
    startAll: (principal, requestId) => {
      effect('memory', 'remember', ['owner']);
      return runtime.dreamAll.start({ requestId }, principal.account);
    },
    stopAll: (principal, runId) => {
      if (runtime.dreamAll.accountOf(runId) !== principal.account) throw notFound('Dream run');
      effect('cancel', undefined, ['owner']);
      return runtime.dreamAll.stop(runId);
    },
    previewAll: (principal, time) => {
      effect('inspect', undefined, ['owner']);
      return runtime.dreamAll.preview(time, principal.account);
    },
    configureAll: (principal, change) => {
      effect('human_decision', undefined, ['owner']);
      return runtime.dreamAll.configure(change, principal.account);
    },
  });
}
