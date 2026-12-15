import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  MessageInteractionsRead,
  MessageInteractionsView,
  ReactionReceipt,
  ReactionSet,
} from '../../contracts/index.ts';
import { MessageTarget, MessageQuote } from '../../contracts/index.ts';
import { envelope } from '../../contracts/index.ts';
import type { MessageInteractionApplication } from '../application/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { Environment } from './route-context.ts';

export const MESSAGE_INTERACTION_INPUTS = { MessageInteractionsRead, ReactionSet };
export const MESSAGE_INTERACTION_OUTPUTS = {
  MessageTarget,
  MessageQuote,
  MessageInteractionsView,
  ReactionReceipt,
};
export const MESSAGE_INTERACTION_ENVELOPES = {
  MessageInteractionsEnvelope: envelope(MessageInteractionsView),
  ReactionReceiptEnvelope: envelope(ReactionReceipt),
};

export function messageInteractionPaths() {
  const post = (operationId: string, body: string, output: string) => ({
    post: {
      operationId,
      parameters: [{ name: 'chatId', in: 'path', required: true, schema: { type: 'string' } }],
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { $ref: `#/components/schemas/${body}` } } },
      },
      responses: {
        '200': {
          description: 'The current reactions on the requested messages',
          content: { 'application/json': { schema: { $ref: `#/components/schemas/${output}` } } },
        },
      },
    },
  });
  return {
    '/api/v1/chats/{chatId}/message-interactions/read': post(
      'message.interactions.read',
      'MessageInteractionsRead',
      'MessageInteractionsEnvelope',
    ),
    '/api/v1/chats/{chatId}/reactions': post(
      'message.reaction.set',
      'ReactionSet',
      'ReactionReceiptEnvelope',
    ),
  };
}

type RouteContext = {
  application: Partial<MessageInteractionApplication>;
  principal: (value: Principal | undefined) => Principal;
  reply: (c: Context<Environment>, data: unknown) => Response;
  noQuery: (url: string) => void;
  jsonBody: (c: Context<Environment>) => Promise<unknown>;
};

export function registerMessageInteractionRoutes(
  app: Hono<Environment>,
  { application, principal, reply, noQuery, jsonBody }: RouteContext,
) {
  app.post(
    '/api/v1/chats/:chatId/message-interactions/read',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      noQuery(c.req.url);
      if (!application.readMessageInteractions)
        throw new ApplicationFailure('unavailable', 'Message reactions are unavailable.');
      return reply(
        c,
        await application.readMessageInteractions(
          principal(c.env.principal),
          c.req.param('chatId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post('/api/v1/chats/:chatId/reactions', bodyLimit({ maxSize: 65536 }), async (c) => {
    noQuery(c.req.url);
    if (!application.setMessageReaction)
      throw new ApplicationFailure('unavailable', 'Message reactions are unavailable.');
    return reply(
      c,
      await application.setMessageReaction(
        principal(c.env.principal),
        c.req.param('chatId'),
        await jsonBody(c),
      ),
    );
  });
}
