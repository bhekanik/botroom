import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { surface as contract } from '../../contracts/index.ts';
import { envelope } from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type {
  ChatActions,
  GroupApplication,
  LibraryApplication,
  PageApplication,
  WorkspaceApplication,
} from '../application/index.ts';
import type { Environment } from './route-context.ts';

export const SURFACE_OUTPUTS = {
  UserRequestsPage: contract.UserRequestsPage,
  QuestionFeedbackReceipt: contract.QuestionFeedbackReceipt,
  Workspace: contract.Workspace,
  ChatRetried: contract.ChatRetried,
  GroupMessageTarget: contract.GroupMessageTarget,
  GroupMessageQuote: contract.GroupMessageQuote,
  GroupMessageInteractionsView: contract.GroupMessageInteractionsView,
  GroupWindowView: contract.GroupWindowView,
  GroupReactionReceipt: contract.GroupReactionReceipt,
  GroupTranscript: contract.GroupTranscript,
  GroupCreated: contract.GroupCreated,
  GroupPosted: contract.GroupPosted,
  GroupChanged: contract.GroupChanged,
  LibraryList: contract.LibraryList,
  LibrarySaved: contract.LibrarySaved,
  LibraryRemoved: contract.LibraryRemoved,
  LibraryDeleted: contract.LibraryDeleted,
  PageList: contract.PageList,
  PageOne: contract.PageOne,
  PageSettings: contract.PageSettings,
};
export const SURFACE_INPUTS = {
  QuestionFeedbackInput: contract.QuestionFeedbackInput,
  ChatRetry: contract.ChatRetry,
  GroupMessageInteractionsRead: contract.GroupMessageInteractionsRead,
  GroupReactionSet: contract.GroupReactionSet,
  GroupCreate: contract.GroupCreate,
  GroupMessage: contract.GroupMessage,
  GroupRetry: contract.GroupRetry,
  GroupMember: contract.GroupMember,
  GroupSettings: contract.GroupSettings,
  GroupRead: contract.GroupRead,
  GroupOperation: contract.GroupOperation,
  LibrarySave: contract.LibrarySave,
  LibraryChange: contract.LibraryChange,
  PageChange: contract.PageChange,
  PageVisibility: contract.PageVisibility,
  PageKeep: contract.PageKeep,
  PageFromCard: contract.PageFromCard,
  PageExpiry: contract.PageExpiry,
};
export const SURFACE_ENVELOPES = Object.fromEntries(
  Object.entries(SURFACE_OUTPUTS).map(([name, schema]) => [`${name}Envelope`, envelope(schema)]),
);

type OperationBuilder = (
  operationId: string,
  description: string,
  response: string,
  options?: { parameters?: unknown[]; body?: string; status?: string; refusals?: string[] },
) => unknown;
type Parameter = (name: string) => unknown;

export function surfacePaths(operation: OperationBuilder, parameter: Parameter, query: Parameter) {
  const chatId = parameter('chatId'),
    groupId = parameter('groupId'),
    runId = parameter('runId'),
    botId = parameter('botId'),
    pageId = parameter('pageId'),
    libraryId = parameter('libraryId');
  return {
    '/api/v1/workspace': {
      get: operation(
        'workspace.read',
        "The account's whole snapshot for the web app: bots, chats, groups, models, computers, jobs, the attention list and the selected chat's cards and tail. With `scope=chat` and `chat`, only the selected chat's own fields and its received and unread attention events. A session reads it; a token reads `state.read`",
        'Workspace',
        { parameters: [query('chat'), query('transcript'), query('scope')] },
      ),
    },
    '/api/v1/chats/{chatId}/requests': {
      get: operation(
        'user_requests.read',
        'Current requests visible to this person in their private conversation',
        'UserRequestsPage',
        { parameters: [chatId, query('offset'), query('limit')] },
      ),
    },
    '/api/v1/chats/{chatId}/question-feedback': {
      post: operation(
        'question.feedback',
        'Mark a visible question unneeded without answering it or changing authority',
        'QuestionFeedbackReceipt',
        { parameters: [chatId], body: 'QuestionFeedbackInput' },
      ),
    },
    '/api/v1/chats/{chatId}/retry': {
      post: operation(
        'chat.retry',
        'The latest turn run again, on another model if the person chose one, or its answer made again; the same operationId returns the same run',
        'ChatRetried',
        { parameters: [chatId], body: 'ChatRetry', status: '202' },
      ),
    },
    '/api/v1/groups': {
      post: operation(
        'group.create',
        'A group of people and bots, with a first message if the person sent one; the same operationId returns the same group',
        'GroupCreated',
        { body: 'GroupCreate', status: '201' },
      ),
    },
    '/api/v1/groups/{groupId}/transcript': {
      get: operation(
        'group.read',
        'Messages, bot replies, status and retries visible to this account. Optional cursors return a bounded window',
        'GroupTranscript',
        { parameters: [groupId, query('before'), query('after'), query('entry'), query('limit')] },
      ),
    },
    '/api/v1/groups/{groupId}/windows/{runId}': {
      get: operation(
        'group.window.read',
        'What one bot reply was given in a group: the messages shown, the ones left out and the notes it could use. Only a member reads it',
        'GroupWindowView',
        { parameters: [groupId, runId] },
      ),
    },
    '/api/v1/groups/{groupId}/message-interactions/read': {
      post: operation(
        'group.message.interactions.read',
        'Reactions on visible group messages for the current member',
        'GroupMessageInteractionsView',
        { parameters: [groupId], body: 'GroupMessageInteractionsRead' },
      ),
    },
    '/api/v1/groups/{groupId}/reactions': {
      post: operation(
        'group.message.reaction.set',
        'The member’s reaction on one group message, without starting work',
        'GroupReactionReceipt',
        { parameters: [groupId], body: 'GroupReactionSet' },
      ),
    },
    '/api/v1/groups/{groupId}/messages': {
      post: operation(
        'group.post',
        'A message to the group, addressed to the bots the person named; the same operationId returns the same message',
        'GroupPosted',
        { parameters: [groupId], body: 'GroupMessage', status: '202' },
      ),
    },
    '/api/v1/groups/{groupId}/retry': {
      post: operation(
        'group.retry',
        "One bot's latest turn in the group run again; the same operationId returns the same run",
        'ChatRetried',
        { parameters: [groupId], body: 'GroupRetry', status: '202' },
      ),
    },
    '/api/v1/groups/{groupId}/read': {
      post: operation(
        'group.mark_read',
        'The group marked read up to a message, or to the newest',
        'GroupChanged',
        { parameters: [groupId], body: 'GroupRead' },
      ),
    },
    '/api/v1/groups/{groupId}/members': {
      post: operation(
        'group.member',
        'One person or one bot added to, or taken out of, the group',
        'GroupChanged',
        { parameters: [groupId], body: 'GroupMember' },
      ),
    },
    '/api/v1/groups/{groupId}/settings': {
      post: operation('group.settings', "The group's name, or whether it is kept", 'GroupChanged', {
        parameters: [groupId],
        body: 'GroupSettings',
      }),
    },
    '/api/v1/groups/{groupId}/leave': {
      post: operation('group.leave', 'The caller leaves the group', 'GroupChanged', {
        parameters: [groupId],
        body: 'GroupOperation',
      }),
    },
    '/api/v1/groups/{groupId}/restore': {
      post: operation('group.restore', 'A group that was tidied away, back', 'GroupChanged', {
        parameters: [groupId],
        body: 'GroupOperation',
      }),
    },
    '/api/v1/bots/{botId}/library': {
      get: operation(
        'library.list',
        "The files this bot's work made, the messages saved to it and the links its tools made, from the conversations the caller may see",
        'LibraryList',
        { parameters: [botId] },
      ),
    },
    '/api/v1/chats/{chatId}/library': {
      post: operation(
        'library.save',
        "A message's text, or a picture in it, saved as a file in the bot's Library; the same operationId returns the same file",
        'LibrarySaved',
        { parameters: [chatId], body: 'LibrarySave', status: '201' },
      ),
    },
    '/api/v1/library/{libraryId}/remove': {
      post: operation(
        'library.remove',
        "A saved file deleted, or a computer's file hidden",
        'LibraryRemoved',
        { parameters: [libraryId], body: 'LibraryChange' },
      ),
    },
    '/api/v1/library/{libraryId}/delete-request': {
      post: operation(
        'library.delete_request',
        'Everything one request made in Google Drive and Calendar deleted; a partial failure is 503 and the rest stay listed',
        'LibraryDeleted',
        { parameters: [libraryId], body: 'LibraryChange' },
      ),
    },
    '/api/v1/pages': {
      get: operation(
        'page.list',
        'The pages the caller published or may see, for one bot or for all',
        'PageList',
        { parameters: [query('bot')] },
      ),
    },
    '/api/v1/pages/{pageId}/visibility': {
      post: operation('page.visibility', 'Who may open the page', 'PageOne', {
        parameters: [pageId],
        body: 'PageVisibility',
      }),
    },
    '/api/v1/pages/{pageId}/keep': {
      post: operation(
        'page.keep',
        'The page kept past its expiry, or let expire again',
        'PageOne',
        { parameters: [pageId], body: 'PageKeep' },
      ),
    },
    '/api/v1/pages/{pageId}/delete': {
      post: operation('page.delete', 'The page taken down', 'PageOne', {
        parameters: [pageId],
        body: 'PageChange',
      }),
    },
    '/api/v1/chats/{chatId}/pages': {
      post: operation(
        'page.from_card',
        'An HTML card of this conversation published as a page; the same card gives the same page',
        'PageOne',
        { parameters: [chatId], body: 'PageFromCard' },
      ),
    },
    '/api/v1/page-settings': {
      get: operation(
        'page_settings.read',
        'How many days a page lasts before it expires',
        'PageSettings',
      ),
      post: operation(
        'page_settings.set',
        'How many days a page lasts before it expires',
        'PageSettings',
        { body: 'PageExpiry' },
      ),
    },
  };
}

export type SurfaceRouteContext = {
  application: Partial<
    ChatActions & GroupApplication & LibraryApplication & PageApplication & WorkspaceApplication
  >;
  principal: (value: Principal | undefined) => Principal;
  reply: (c: Context<Environment>, data: unknown, status?: 200 | 201 | 202) => Response;
  noQuery: (url: string) => void;
  uniqueQuery: (url: string, allowed: readonly string[]) => Record<string, string>;
  jsonBody: (c: Context<Environment>) => Promise<unknown>;
};

export function registerSurfaceRoutes(app: Hono<Environment>, ctx: SurfaceRouteContext) {
  const { application, principal, reply, noQuery, uniqueQuery, jsonBody } = ctx;
  type Ops = Required<NonNullable<typeof application>>;
  const ops = (): Ops => {
    if (
      !application.readWorkspace ||
      !application.listPages ||
      !application.readGroup ||
      !application.readLibrary ||
      !application.retryChat
    )
      throw new ApplicationFailure('unavailable', 'The conversation surface is unavailable.');
    return application as Ops;
  };
  const small = bodyLimit({ maxSize: 65536 });
  const large = bodyLimit({ maxSize: 524288 });
  const who = (c: Context<Environment>) => principal(c.env.principal);
  const read = (
    path: string,
    run: (ops: Ops, who: Principal, params: Record<string, string>) => Promise<unknown>,
  ) =>
    app.get(path, async (c) => {
      const o = ops();
      noQuery(c.req.url);
      return reply(c, await run(o, who(c), c.req.param()));
    });
  const write = (
    path: string,
    run: (
      ops: Ops,
      who: Principal,
      params: Record<string, string>,
      body: unknown,
    ) => Promise<unknown>,
    status: 200 | 201 | 202 = 200,
    limit = small,
  ) =>
    app.post(path, limit, async (c) => {
      const o = ops();
      noQuery(c.req.url);
      return reply(c, await run(o, who(c), c.req.param(), await jsonBody(c)), status);
    });

  app.get('/api/v1/chats/:chatId/requests', async (c) => {
    const o = ops();
    return reply(
      c,
      await o.readUserRequests(
        who(c),
        c.req.param('chatId'),
        uniqueQuery(c.req.url, ['offset', 'limit']),
      ),
    );
  });
  write('/api/v1/chats/:chatId/question-feedback', (o, p, a, body) =>
    o.markQuestionUnneeded(p, a.chatId!, body),
  );
  app.get('/api/v1/workspace', async (c) => {
    const started = performance.now();
    const o = ops();
    const query = uniqueQuery(c.req.url, ['chat', 'transcript', 'scope']);
    const state = await o.readWorkspace(who(c), query).catch((error: unknown) => {
      if (
        query.chat &&
        c.req.header('botroom-prefetch') === '1' &&
        error instanceof ApplicationFailure &&
        error.code === 'not_found'
      )
        return null;
      throw error;
    });
    if (!state) return c.body(null, 204);
    const read = performance.now();
    const response = reply(c, state);
    const done = performance.now();
    response.headers.set(
      'Server-Timing',
      `read;dur=${(read - started).toFixed(1)}, encode;dur=${(done - read).toFixed(1)}`,
    );
    return response;
  });
  write('/api/v1/chats/:chatId/retry', (o, p, a, body) => o.retryChat(p, a.chatId!, body), 202);
  write('/api/v1/groups', (o, p, _, body) => o.createGroup(p, body), 201);
  app.get('/api/v1/groups/:groupId/transcript', async (c) => {
    const o = ops();
    return reply(
      c,
      await o.readGroup(
        who(c),
        c.req.param('groupId'),
        uniqueQuery(c.req.url, ['before', 'after', 'entry', 'limit']),
      ),
    );
  });
  read('/api/v1/groups/:groupId/windows/:runId', (o, p, a) =>
    o.readGroupWindow(p, a.groupId!, a.runId!),
  );
  write('/api/v1/groups/:groupId/message-interactions/read', (o, p, a, body) =>
    o.readGroupMessageInteractions(p, a.groupId!, body),
  );
  write('/api/v1/groups/:groupId/reactions', (o, p, a, body) =>
    o.setGroupMessageReaction(p, a.groupId!, body),
  );
  write(
    '/api/v1/groups/:groupId/messages',
    (o, p, a, body) => o.postInGroup(p, a.groupId!, body),
    202,
  );
  write(
    '/api/v1/groups/:groupId/retry',
    (o, p, a, body) => o.retryInGroup(p, a.groupId!, body),
    202,
  );
  write('/api/v1/groups/:groupId/read', (o, p, a, body) => o.readGroupThrough(p, a.groupId!, body));
  write('/api/v1/groups/:groupId/members', (o, p, a, body) =>
    o.changeGroupMember(p, a.groupId!, body),
  );
  write('/api/v1/groups/:groupId/settings', (o, p, a, body) =>
    o.changeGroupSettings(p, a.groupId!, body),
  );
  write('/api/v1/groups/:groupId/leave', (o, p, a, body) => o.leaveGroup(p, a.groupId!, body));
  write('/api/v1/groups/:groupId/restore', (o, p, a, body) => o.restoreGroup(p, a.groupId!, body));
  read('/api/v1/bots/:botId/library', (o, p, a) => o.readLibrary(p, a.botId!));
  write(
    '/api/v1/chats/:chatId/library',
    (o, p, a, body) => o.saveToLibrary(p, a.chatId!, body),
    201,
    large,
  );
  write('/api/v1/library/:libraryId/remove', (o, p, a, body) =>
    o.removeFromLibrary(p, a.libraryId!, body),
  );
  write('/api/v1/library/:libraryId/delete-request', (o, p, a, body) =>
    o.deleteLibraryRequest(p, a.libraryId!, body),
  );
  app.get('/api/v1/pages', async (c) => {
    const o = ops();
    return reply(c, await o.listPages(who(c), uniqueQuery(c.req.url, ['bot']).bot));
  });
  write('/api/v1/pages/:pageId/visibility', (o, p, a, body) =>
    o.setPageVisibility(p, a.pageId!, body),
  );
  write('/api/v1/pages/:pageId/keep', (o, p, a, body) => o.keepPage(p, a.pageId!, body));
  write('/api/v1/pages/:pageId/delete', (o, p, a, body) => o.deletePage(p, a.pageId!, body));
  write('/api/v1/chats/:chatId/pages', (o, p, a, body) =>
    o.publishPageFromCard(p, a.chatId!, body),
  );
  read('/api/v1/page-settings', (o, p) => o.readPageSettings(p));
  write('/api/v1/page-settings', (o, p, _, body) => o.setPageExpiry(p, body));
}
