import { createAboutYouApplication } from './about-you.ts';
import type { AboutYouDependencies } from './about-you.ts';
import { createConstraintApplication } from './constraints.ts';
import { createKnowledgeApplication } from './knowledge.ts';
import { createSkillApplication } from './skills.ts';
import { ApplicationFailure, WORKSPACE_OWNER } from '../access/index.ts';
import { parseImport } from '../skills/index.ts';
import type { GuardPrivacy } from './application-guards.ts';
import type { Person, Principal } from '../access/index.ts';
import type { AboutYou, Constraints, Knowledge } from '../memory/index.ts';
import type { Policy } from '../policy/index.ts';
import type { NativeSkills, SkillProposals } from '../skills/index.ts';
import type { ChatRow, Store } from '../store/index.ts';

type MemoryRuntime = {
  store: Pick<Store, 'chat' | 'bot' | 'db'>;
  policy: Pick<Policy, 'decide'>;
  aboutYou?: Pick<
    AboutYou,
    'view' | 'exportMarkdown' | 'add' | 'update' | 'remove' | 'restore' | 'forget' | 'setEnabled'
  > | null;
  people?: (() => Person[]) | null;
  knowledge: Pick<
    Knowledge,
    'search' | 'read' | 'export' | 'save' | 'retire' | 'shareRequest' | 'restore' | 'rebuild'
  >;
  knowledgeSources: (
    chat: ChatRow,
    source: { chatId: string; entryId: string | number },
  ) => Promise<Parameters<Knowledge['save']>[2]>;
  skills: Pick<NativeSkills, 'inspect' | 'change' | 'user'>;
  appGuide: (account: string) => unknown;
  skillProposals: Pick<SkillProposals, 'approve' | 'reject'>;
  constraints: Pick<Constraints, 'decide'>;
};

const notFound = (what: string) => new ApplicationFailure('not_found', `${what} not found.`);
const denied = (words: string) => new ApplicationFailure('operation_denied', words);

export function createMemoryApplications({
  runtime,
  privacy,
  assertPrincipal,
}: {
  runtime: MemoryRuntime;
  privacy: GuardPrivacy;
  assertPrincipal: AboutYouDependencies['assertPrincipal'];
}) {
  const chatOf = (principal: Principal, chatId: string) => {
    let chat: ChatRow | null = null;
    if (typeof chatId === 'string' && privacy.canSeeChat(principal.account, chatId)) {
      try {
        chat = runtime.store.chat(chatId);
      } catch {}
    }
    if (!chat) throw notFound('Chat');
    return chat;
  };
  const seeBot = (principal: Principal, botId: string) => {
    if (typeof botId !== 'string' || !privacy.canSeeBot(principal.account, botId))
      throw notFound('Bot');
  };
  const ownBot = (principal: Principal, botId: string) => {
    seeBot(principal, botId);
    if (!privacy.ownsBot(principal.account, botId))
      throw denied('Only this bot’s owner can change it.');
  };
  const lineage = (chat: ChatRow) => [...chat.lineage, chat.botId];
  const requirePolicy = (
    action: 'inspect' | 'memory',
    resource: string,
    chat: ChatRow,
    { strict = false } = {},
  ) => {
    const decision = runtime.policy.decide({ action, resource }, lineage(chat)).decision;
    if (strict ? decision !== 'allow' : decision === 'deny')
      throw denied(
        action === 'inspect'
          ? 'Knowledge inspection blocked by policy.'
          : 'Knowledge action blocked by policy.',
      );
  };

  const about = () => {
    if (!runtime.aboutYou) throw new ApplicationFailure('unavailable', 'About you is unavailable.');
    return runtime.aboutYou;
  };
  const nameOf = (principal: Principal) =>
    runtime.people?.().find((person) => person.key === principal.account)?.name;
  const aboutYou = createAboutYouApplication({
    assertPrincipal,
    view: (principal) => ({ ...about().view(principal.account), name: nameOf(principal) ?? null }),
    exportMarkdown: (principal) => about().exportMarkdown(principal.account, nameOf(principal)),
    add: (principal, input) => about().add(principal.account, input),
    update: (principal, input) => about().update(principal.account, input),
    remove: (principal, input) => about().remove(principal.account, input),
    restore: (principal, input) => about().restore(principal.account, input),
    forget: (principal, input) => about().forget(principal.account, input),
    setEnabled: (principal, input) => ({
      ...about().setEnabled(principal.account, input),
      name: nameOf(principal) ?? null,
    }),
  });

  const knowledge = createKnowledgeApplication({
    assertPrincipal,
    chatBot: (principal, chatId) => chatOf(principal, chatId).botId,
    ownBot,
    search: (principal, chatId, query) => {
      const chat = chatOf(principal, chatId);
      requirePolicy('inspect', 'knowledge_search', chat, { strict: true });
      return runtime.knowledge.search(chat.botId, query, { scope: { account: principal.account } });
    },
    read: (principal, chatId, noteId) => {
      const chat = chatOf(principal, chatId);
      requirePolicy('inspect', 'knowledge_search', chat, { strict: true });
      return runtime.knowledge.read(chat.botId, noteId, { account: principal.account });
    },
    exportCopy: (principal, chatId) => {
      const chat = chatOf(principal, chatId);
      requirePolicy('inspect', 'knowledge_export', chat, { strict: true });
      return runtime.knowledge.export(chat.botId, { account: principal.account });
    },
    save: async (principal, chatId, { source, ...change }) => {
      const chat = chatOf(principal, chatId);
      requirePolicy('memory', 'knowledge_save', chat);
      if (source === undefined) return runtime.knowledge.save(chat.botId, change);
      const sources = await runtime.knowledgeSources(chat, { chatId, entryId: source.entryId });
      return runtime.knowledge.save(chat.botId, change, sources, undefined, undefined, undefined, {
        account: principal.account,
      });
    },
    forget: (principal, chatId, noteId, change) => {
      const chat = chatOf(principal, chatId);
      requirePolicy('memory', 'knowledge_save', chat);
      return runtime.knowledge.retire(chat.botId, { id: noteId, ...change });
    },
    share: (principal, chatId, noteId, { expectedRevision, requestId }) => {
      requirePolicy('memory', 'knowledge_share', chatOf(principal, chatId));
      return runtime.knowledge.shareRequest(
        chatId,
        noteId,
        expectedRevision,
        `owner-knowledge-${chatId}-${requestId}`,
        Date.now() + 10 * 60_000,
      );
    },
    restore: (principal, chatId, bundle) => {
      const chat = chatOf(principal, chatId);
      requirePolicy('memory', 'knowledge_save', chat);
      return runtime.knowledge.restore(chat.botId, bundle);
    },
    rebuild: (principal, chatId) => {
      requirePolicy('memory', 'knowledge_save', chatOf(principal, chatId));
      return runtime.knowledge.rebuild();
    },
  });

  let importing = false;
  const skills = createSkillApplication({
    assertPrincipal,
    seeBot,
    seeChat: (principal, chatId) => {
      chatOf(principal, chatId);
    },
    mayChange: (principal, botId) => {
      const owns =
        botId !== null && privacy.ownsBot(principal.account, runtime.store.bot(botId).id);
      if (principal.account !== WORKSPACE_OWNER && !owns)
        throw denied(
          'Only the workspace owner can change skills for every bot or for bots you don’t own.',
        );
      if (botId !== null && !owns) throw denied('Only this bot’s owner can change it.');
    },
    seeDraft: (principal, draftId) => {
      const row = runtime.store.db
        .prepare('SELECT chatId FROM skill_proposals WHERE id=?')
        .get(draftId);
      if (row && !privacy.canSeeChat(principal.account, row.chatId)) throw notFound('Skill draft');
    },
    inspect: (principal, botId, chatId) => ({
      ...runtime.skills.inspect(botId, chatId),
      appGuide: runtime.appGuide(principal.account),
    }),
    change: (_principal, change) => runtime.skills.change(change, 'owner'),
    listMine: (principal) => runtime.skills.user.list(principal.account),
    readMine: (principal, skillId) => runtime.skills.user.get(principal.account, skillId),
    createMine: (principal, change) => runtime.skills.user.create(principal.account, change),
    updateMine: (principal, change) => runtime.skills.user.update(principal.account, change),
    stateMine: (principal, change) => runtime.skills.user.setState(principal.account, change),
    scopeMine: (principal, change) => runtime.skills.user.setScope(principal.account, change),
    parse: (_principal, files) => parseImport(files),
    importZip: async (principal, bytes) => {
      if (importing)
        throw new ApplicationFailure(
          'unavailable',
          'Another skill import is being read. Try again in a moment.',
        );
      importing = true;
      try {
        return await runtime.skills.user.stageImport(principal.account, bytes);
      } finally {
        importing = false;
      }
    },
    approve: (principal, change) => runtime.skillProposals.approve(change, principal.account),
    reject: (principal, change) => runtime.skillProposals.reject(change, principal.account),
  });

  const constraints = createConstraintApplication({
    assertPrincipal,
    seeChat: (principal, chatId) => {
      chatOf(principal, chatId);
    },
    decide: (principal, { id, chatId, keep }) => {
      const chat = chatOf(principal, chatId);
      if (
        runtime.policy.decide({ action: 'memory', resource: 'constraint' }, lineage(chat))
          .decision === 'deny'
      )
        throw denied('Rule changes are blocked by policy.');
      return runtime.constraints.decide(chatId, principal.account, { id }, keep, {
        human: true,
        person: true,
      });
    },
  });

  return { ...aboutYou, ...knowledge, ...skills, ...constraints };
}
