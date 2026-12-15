import {
  Workspace,
  WorkspaceChatScope,
  WorkspaceQuery,
  WORKSPACE_ACCOUNT_FIELDS,
  WORKSPACE_CHAT_ATTENTION_FIELDS,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { sessionOperations } from './session-operations.ts';
import { parseInput, sessionWrite } from './refusals.ts';
import { UserRequestPageSchema, UserRequestQuery } from '../../contracts/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import { QuestionFeedbackInput, QuestionFeedbackReceipt } from '../../contracts/index.ts';
import type { UserRequests } from '../conversation/index.ts';

export type WorkspaceDependencies = {
  requests?: (
    principal: Principal,
    chatId: string,
    query: { offset?: string; limit?: string },
  ) => unknown;
  feedback?: (
    principal: Principal,
    chatId: string,
    requestId: string,
  ) => ReturnType<UserRequests['markUnneeded']>;
  assertPrincipal: (principal: Principal) => Promise<void>;
  read: (
    principal: Principal,
    query: {
      chat?: string | undefined;
      transcript?: 'none' | undefined;
      scope?: 'chat' | undefined;
    },
  ) => Promise<unknown>;
};

export function createWorkspaceApplication(deps: WorkspaceDependencies) {
  const { bare } = sessionOperations(deps.assertPrincipal);
  return {
    markQuestionUnneeded(principal: Principal, chatId: string, input: unknown) {
      return sessionWrite(
        deps.assertPrincipal,
        principal,
        'mark a question unneeded',
        'a requestId',
        QuestionFeedbackInput,
        input,
        QuestionFeedbackReceipt,
        () => {},
        (change) => {
          if (!deps.feedback)
            throw new ApplicationFailure('unavailable', 'Question feedback is unavailable.');
          return deps.feedback(principal, chatId, change.requestId);
        },
      );
    },
    readUserRequests(
      principal: Principal,
      chatId: string,
      query: Record<string, string | undefined>,
    ) {
      const parsed = parseInput(UserRequestQuery, query, '?offset= and ?limit=, or no query');
      return bare(principal, 'read requests', UserRequestPageSchema, () => {
        if (!deps.requests)
          throw new ApplicationFailure('unavailable', 'Requests are unavailable.');
        return deps.requests(principal, chatId, parsed);
      });
    },
    readWorkspace(principal: Principal, query: Record<string, string | undefined>) {
      const { scope, ...parsed } = parseInput(
        WorkspaceQuery,
        query,
        '?chat=, ?transcript=none and ?scope=chat with ?chat=, or no query',
      );
      const read = () => deps.read(principal, { ...parsed, ...(scope ? { scope } : {}) });
      return scope === 'chat'
        ? bare(principal, 'read the workspace', ChatScopeOut, read)
        : bare(principal, 'read the workspace', Workspace, read);
    },
  };
}
const ChatScopeOut = {
  parse: (value: unknown) =>
    WorkspaceChatScope.parse(chatScopeOf(value as Record<string, unknown>)),
};
function chatScopeOf(state: Record<string, unknown>) {
  const scoped: Record<string, unknown> = { ...state };
  for (const field of WORKSPACE_ACCOUNT_FIELDS) delete scoped[field];
  const attention = state.attention as Record<string, unknown> | undefined;
  if (attention)
    scoped.attention = Object.fromEntries([
      ['context', attention.context],
      ...WORKSPACE_CHAT_ATTENTION_FIELDS.map((field) => [field, attention[field] ?? []]),
    ]);
  return scoped;
}
export type WorkspaceApplication = ReturnType<typeof createWorkspaceApplication>;
