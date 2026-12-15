import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import { ApplicationFailure } from '../access/index.ts';

import type { ScheduleApplication, DreamApplication } from '../application/index.ts';

import type { Environment, HttpRouteContext } from './route-context.ts';
export function registerWorkRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, principal, noQuery, jsonBody, reply } = ctx;
  for (const action of ['pause', 'resume'] as const) {
    app.post(
      `/api/v1/work-items/:workItemId/${action}`,
      bodyLimit({ maxSize: 65536 }),
      async (c) => {
        noQuery(c.req.url);
        const control = action === 'pause' ? application.pauseWorkItem : application.resumeWorkItem;
        if (!control)
          throw new ApplicationFailure(
            'unavailable',
            'Work controls are unavailable. Reload and try again.',
          );
        return reply(
          c,
          await control(principal(c.env.principal), c.req.param('workItemId'), await jsonBody(c)),
        );
      },
    );
  }
  const schedules = () => {
    if (!application.readSchedules || !application.createSchedule)
      throw new ApplicationFailure('unavailable', 'Schedules are unavailable.');
    return application as typeof application & Required<ScheduleApplication>;
  };
  const dream = () => {
    if (!application.startDream || !application.startDreamAll)
      throw new ApplicationFailure('unavailable', 'Dreaming is unavailable.');
    return application as typeof application & Required<DreamApplication>;
  };
  app.get('/api/v1/bots/:botId/schedules', async (c) => {
    const ops = schedules();
    noQuery(c.req.url);
    return reply(c, await ops.readSchedules(principal(c.env.principal), c.req.param('botId')));
  });
  app.post('/api/v1/schedules/preview', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = schedules();
    noQuery(c.req.url);
    return reply(c, await ops.previewSchedule(principal(c.env.principal), await jsonBody(c)));
  });
  app.post('/api/v1/chats/:chatId/schedules', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = schedules();
    noQuery(c.req.url);
    const created = await ops.createSchedule(
      principal(c.env.principal),
      c.req.param('chatId'),
      await jsonBody(c),
    );
    return reply(c, created, created.replayed ? 200 : 201);
  });
  app.post('/api/v1/schedules/:scheduleId/enabled', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = schedules();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.enableSchedule(
        principal(c.env.principal),
        c.req.param('scheduleId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/goals/:workItemId', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = schedules();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.actOnGoal(principal(c.env.principal), c.req.param('workItemId'), await jsonBody(c)),
    );
  });
  app.post('/api/v1/schedules/:scheduleId/run', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = schedules();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.runSchedule(
        principal(c.env.principal),
        c.req.param('scheduleId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/schedules/:scheduleId/snooze', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = schedules();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.snoozeSchedule(
        principal(c.env.principal),
        c.req.param('scheduleId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/schedules/:scheduleId/skip', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = schedules();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.skipSchedule(
        principal(c.env.principal),
        c.req.param('scheduleId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/schedules/:scheduleId/edit', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = schedules();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.editSchedule(
        principal(c.env.principal),
        c.req.param('scheduleId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/schedules/:scheduleId/delete', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = schedules();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.deleteSchedule(
        principal(c.env.principal),
        c.req.param('scheduleId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/schedules/:scheduleId/standing', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = schedules();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.setScheduleStanding(
        principal(c.env.principal),
        c.req.param('scheduleId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/standing-actions/:actionId/undo', async (c) => {
    const ops = schedules();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.undoStandingAction(principal(c.env.principal), c.req.param('actionId')),
    );
  });
  app.post(
    '/api/v1/schedule-proposals/:proposalId/decision',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = schedules();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.decideScheduleProposal(
          principal(c.env.principal),
          c.req.param('proposalId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post(
    '/api/v1/schedule-changes/:changeId/decision',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = schedules();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.decideScheduleChange(
          principal(c.env.principal),
          c.req.param('changeId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post('/api/v1/chats/:chatId/dream', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = dream();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.startDream(principal(c.env.principal), c.req.param('chatId'), await jsonBody(c)),
      202,
    );
  });
  app.post('/api/v1/chats/:chatId/dream/exclusion', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = dream();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.setDreamExclusion(
        principal(c.env.principal),
        c.req.param('chatId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/dream-jobs/:jobId/stop', async (c) => {
    const ops = dream();
    noQuery(c.req.url);
    return reply(c, await ops.stopDream(principal(c.env.principal), c.req.param('jobId')));
  });
  app.post('/api/v1/dream-jobs/:jobId/undo', async (c) => {
    const ops = dream();
    noQuery(c.req.url);
    return reply(c, await ops.undoDream(principal(c.env.principal), c.req.param('jobId')));
  });
  app.post('/api/v1/bots/:botId/dream/preview', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = dream();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.previewDream(principal(c.env.principal), c.req.param('botId'), await jsonBody(c)),
    );
  });
  app.post('/api/v1/bots/:botId/dream/configure', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = dream();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.configureDream(principal(c.env.principal), c.req.param('botId'), await jsonBody(c)),
    );
  });
  app.post('/api/v1/dream-all', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = dream();
    noQuery(c.req.url);
    return reply(c, await ops.startDreamAll(principal(c.env.principal), await jsonBody(c)), 202);
  });
  app.post('/api/v1/dream-all/runs/:runId/stop', async (c) => {
    const ops = dream();
    noQuery(c.req.url);
    return reply(c, await ops.stopDreamAll(principal(c.env.principal), c.req.param('runId')));
  });
  app.post('/api/v1/dream-all/preview', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = dream();
    noQuery(c.req.url);
    return reply(c, await ops.previewDreamAll(principal(c.env.principal), await jsonBody(c)));
  });
  app.post('/api/v1/dream-all/configure', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = dream();
    noQuery(c.req.url);
    return reply(c, await ops.configureDreamAll(principal(c.env.principal), await jsonBody(c)));
  });
}
