import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { MEETING_MAX_AUDIO_BYTES, envelope, meetings } from '../../contracts/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { MeetingsApplication } from '../application/index.ts';
import { operationBuilder, pathParameter, queryParameter } from './openapi-operation.ts';
import type { Application, Environment, HttpRouteContext } from './route-context.ts';

const AUDIO_ARRIVAL_MS = 120_000;

export const MEETING_OUTPUTS = {
  MeetingRecord: meetings.MeetingRecord,
  MeetingList: meetings.MeetingList,
  MeetingCreated: meetings.MeetingCreated,
  MeetingDeleted: meetings.MeetingDeleted,
};

export const MEETING_INPUTS = {
  MeetingCreate: meetings.MeetingCreate,
  MeetingDelete: meetings.MeetingDelete,
};

export const MEETING_ENVELOPES = Object.fromEntries(
  Object.entries(MEETING_OUTPUTS).map(([name, schema]) => [`${name}Envelope`, envelope(schema)]),
);

export function registerMeetingRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, principal, uniqueQuery, noQuery, jsonBody, reply } = ctx;
  const ops = () => {
    if (
      !application.listMeetings ||
      !application.createMeeting ||
      !application.createMeetingAudio ||
      !application.deleteMeeting
    )
      throw new ApplicationFailure('unavailable', 'Meetings are unavailable.');
    return application as Application & Required<MeetingsApplication>;
  };

  app.get('/api/v1/meetings', async (c) => {
    const query = uniqueQuery(c.req.url, ['botId']);
    return reply(c, await ops().listMeetings(principal(c.env.principal), query));
  });

  app.post('/api/v1/meetings', bodyLimit({ maxSize: 262_144 }), async (c) => {
    noQuery(c.req.url);
    const created = await ops().createMeeting(principal(c.env.principal), await jsonBody(c));
    return reply(c, created, created.replayed ? 200 : 201);
  });

  app.post('/api/v1/meetings/audio', bodyLimit({ maxSize: MEETING_MAX_AUDIO_BYTES }), async (c) => {
    const query = uniqueQuery(c.req.url, ['botId', 'title', 'durationSec', 'operationId']);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arrival = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new ApplicationFailure(
              'invalid_input',
              'That meeting recording took too long to arrive. Try again.',
              'not_accepted',
              'timeout',
            ),
          ),
        AUDIO_ARRIVAL_MS,
      );
    });
    let bytes: ArrayBuffer;
    try {
      bytes = await Promise.race([c.req.arrayBuffer(), arrival]);
    } finally {
      clearTimeout(timer);
    }
    const created = await ops().createMeetingAudio(principal(c.env.principal), {
      query,
      context: c.req.header('x-botroom-context'),
      bytes: Buffer.from(bytes),
      type: c.req.header('content-type'),
      signal: c.req.raw.signal,
    });
    return reply(c, created, created.replayed ? 200 : 201);
  });

  app.post('/api/v1/meetings/:meetingId/delete', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await ops().deleteMeeting(
        principal(c.env.principal),
        c.req.param('meetingId'),
        await jsonBody(c),
      ),
    );
  });
}

export function meetingPaths(json: (name: string) => unknown) {
  const operation = operationBuilder(json);
  const meetingId = pathParameter('meetingId');
  return {
    '/api/v1/meetings': {
      get: operation(
        'meetings.list',
        'Recent meetings captured by this account, optionally filtered by botId',
        'MeetingList',
        { parameters: [queryParameter('botId')], refusals: ['400', '401', '403', '404'] },
      ),
      post: operation(
        'meetings.create',
        'Save a meeting transcript and ask the chosen bot to extract structured notes and action items',
        'MeetingCreated',
        {
          body: 'MeetingCreate',
          status: '201',
          refusals: ['400', '401', '403', '404'],
        },
      ),
    },
    '/api/v1/meetings/audio': {
      post: {
        operationId: 'meetings.audio',
        parameters: [
          queryParameter('botId'),
          queryParameter('title'),
          queryParameter('durationSec'),
          queryParameter('operationId'),
          { name: 'X-Botroom-Context', in: 'header', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: { 'audio/*': { schema: { type: 'string', format: 'binary' } } },
        },
        responses: {
          '200': {
            description: 'Existing replayed meeting capture',
            content: json('MeetingCreatedEnvelope'),
          },
          '201': {
            description:
              'Audio transcribed and handed off to the chosen bot for notes and action items',
            content: json('MeetingCreatedEnvelope'),
          },
          '400': {
            description: 'Invalid request or empty recording',
            content: json('ErrorEnvelope'),
          },
          '409': { description: 'Stale account context', content: json('ErrorEnvelope') },
          '413': { description: 'Audio exceeds 25 MiB limit', content: json('ErrorEnvelope') },
        },
      },
    },
    '/api/v1/meetings/{meetingId}/delete': {
      post: operation('meetings.delete', 'Remove one captured meeting record', 'MeetingDeleted', {
        parameters: [meetingId],
        body: 'MeetingDelete',
        refusals: ['400', '401', '403', '404'],
      }),
    },
  };
}
