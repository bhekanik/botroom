import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import { ApplicationFailure } from '../access/index.ts';

import { DESK_MAX_UPLOAD_BYTES } from '../../contracts/index.ts';

import { revalidatedBody } from './revalidated-download.ts';
import type { Environment, HttpRouteContext } from './route-context.ts';
const DOWNLOAD_CHUNK_BYTES = 64 * 1024;
async function* chunksOf(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.length; at += DOWNLOAD_CHUNK_BYTES)
    yield bytes.subarray(at, at + DOWNLOAD_CHUNK_BYTES);
}
export function registerConversationRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, meta, principal, uniqueQuery } = ctx;
  const conversation = () => {
    if (
      !application.openDesk ||
      !application.readTranscript ||
      !application.uploadAttachment ||
      !application.deleteAttachment ||
      !application.readResource ||
      !application.readRunDetails
    )
      throw new ApplicationFailure('unavailable', 'The conversation is unavailable.');
    return {
      openDesk: application.openDesk,
      readTranscript: application.readTranscript,
      uploadAttachment: application.uploadAttachment,
      deleteAttachment: application.deleteAttachment,
      readResource: application.readResource,
      readRunDetails: application.readRunDetails,
      dismissConversationRequest: application.dismissConversationRequest,
    };
  };
  app.post('/api/v1/desks', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = conversation();
    if (new URL(c.req.url).search)
      throw new ApplicationFailure('invalid_input', 'Unsupported desk query.');
    if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
      return c.json(
        {
          error: {
            code: 'unsupported_media',
            message: 'Expected application/json.',
            retryable: false,
            requestId: c.get('requestId'),
            outcome: 'not_accepted',
          },
        },
        415,
      );
    let input: unknown;
    try {
      input = await c.req.json();
    } catch {
      throw new ApplicationFailure('invalid_input', 'Request body must be JSON.');
    }
    return c.json(
      {
        data: await ops.openDesk(principal(c.env.principal), input),
        meta: meta(c.get('requestId')),
      },
      201,
    );
  });
  app.get('/api/v1/chats/:chatId/transcript', async (c) => {
    const ops = conversation();
    const query = uniqueQuery(c.req.url, [
      'before',
      'after',
      'around',
      'entry',
      'journal',
      'limit',
      'view',
    ]);
    return c.json({
      data: await ops.readTranscript(principal(c.env.principal), c.req.param('chatId'), query),
      meta: meta(c.get('requestId')),
    });
  });
  app.get('/api/v1/runs/:runId/details', async (c) => {
    const ops = conversation();
    if (new URL(c.req.url).search)
      throw new ApplicationFailure('invalid_input', 'Unsupported run details query.');
    return c.json({
      data: await ops.readRunDetails(principal(c.env.principal), c.req.param('runId')),
      meta: meta(c.get('requestId')),
    });
  });
  app.post(
    '/api/v1/chats/:chatId/attachments',
    bodyLimit({ maxSize: DESK_MAX_UPLOAD_BYTES }),
    async (c) => {
      const ops = conversation();
      const query = uniqueQuery(c.req.url, ['operationId', 'name']);
      const mime = c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase();
      return c.json(
        {
          data: await ops.uploadAttachment(principal(c.env.principal), c.req.param('chatId'), {
            operationId: query.operationId,
            name: query.name,
            mime,
            bytes: Buffer.from(await c.req.arrayBuffer()),
          }),
          meta: meta(c.get('requestId')),
        },
        201,
      );
    },
  );
  app.post('/api/v1/chats/:chatId/attachments/:attachmentId/delete', async (c) => {
    const ops = conversation();
    if (new URL(c.req.url).search)
      throw new ApplicationFailure('invalid_input', 'Unsupported attachment query.');
    return c.json({
      data: await ops.deleteAttachment(
        principal(c.env.principal),
        c.req.param('chatId'),
        c.req.param('attachmentId'),
      ),
      meta: meta(c.get('requestId')),
    });
  });
  app.post('/api/v1/chats/:chatId/conversation-requests/:requestId/dismiss', async (c) => {
    const ops = conversation();
    if (!ops.dismissConversationRequest)
      throw new ApplicationFailure('unavailable', 'Request dismissal is unavailable.');
    if (new URL(c.req.url).search)
      throw new ApplicationFailure('invalid_input', 'Unsupported request query.');
    return c.json({
      data: await ops.dismissConversationRequest(
        principal(c.env.principal),
        c.req.param('chatId'),
        c.req.param('requestId'),
      ),
      meta: meta(c.get('requestId')),
    });
  });
  app.get('/api/v1/resources/:resourceId/content', async (c) => {
    const ops = conversation();
    if (new URL(c.req.url).search)
      throw new ApplicationFailure('invalid_input', 'Unsupported resource query.');
    const who = principal(c.env.principal);
    if (who.token && !c.env.revalidate)
      throw new ApplicationFailure('unavailable', 'Token revalidation is unavailable.');
    const file = await ops.readResource(who, c.req.param('resourceId'));
    const body = revalidatedBody(
      chunksOf(file.bytes),
      who.token ? c.env.revalidate! : async () => true,
    );
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': file.mime,
        'Content-Length': String(file.bytes.length),
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name).replace(/'/g, '%27')}`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    });
  });
}
