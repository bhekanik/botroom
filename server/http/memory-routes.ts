import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import { ApplicationFailure } from '../access/index.ts';

import type {
  AboutYouApplication,
  ConstraintApplication,
  KnowledgeApplication,
  SkillApplication,
} from '../application/index.ts';

import type { Environment, HttpRouteContext } from './route-context.ts';
const SKILL_IMPORT_MAX_BYTES = 32 * 1024 * 1024;
export function registerMemoryRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, principal, uniqueQuery, noQuery, jsonBody, reply } = ctx;
  const memory = () => {
    if (!application.readAboutYou || !application.saveNote || !application.readSkills)
      throw new ApplicationFailure('unavailable', 'Memory, knowledge and skills are unavailable.');
    return application as typeof application &
      Required<
        AboutYouApplication & KnowledgeApplication & SkillApplication & ConstraintApplication
      >;
  };
  const skillBody = { maxSize: 262144 };
  app.get('/api/v1/about-you', async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(c, await ops.readAboutYou(principal(c.env.principal)));
  });
  app.get('/api/v1/about-you/export', async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(c, await ops.exportAboutYou(principal(c.env.principal)));
  });
  app.post('/api/v1/about-you/entries', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(c, await ops.addAboutYou(principal(c.env.principal), await jsonBody(c)), 201);
  });
  app.post(
    '/api/v1/about-you/entries/:entryId/update',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = memory();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.updateAboutYou(
          principal(c.env.principal),
          c.req.param('entryId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post(
    '/api/v1/about-you/entries/:entryId/remove',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = memory();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.removeAboutYou(
          principal(c.env.principal),
          c.req.param('entryId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post(
    '/api/v1/about-you/entries/:entryId/restore',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = memory();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.restoreAboutYou(
          principal(c.env.principal),
          c.req.param('entryId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post(
    '/api/v1/about-you/entries/:entryId/forget',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = memory();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.forgetAboutYou(
          principal(c.env.principal),
          c.req.param('entryId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post('/api/v1/about-you/setting', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(c, await ops.setAboutYouEnabled(principal(c.env.principal), await jsonBody(c)));
  });
  app.get('/api/v1/chats/:chatId/knowledge', async (c) => {
    const ops = memory();
    return reply(
      c,
      await ops.searchKnowledge(
        principal(c.env.principal),
        c.req.param('chatId'),
        uniqueQuery(c.req.url, ['q']),
      ),
    );
  });
  app.get('/api/v1/chats/:chatId/knowledge/export', async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(c, await ops.exportKnowledge(principal(c.env.principal), c.req.param('chatId')));
  });
  app.get('/api/v1/chats/:chatId/knowledge/notes/:noteId', async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.readNote(principal(c.env.principal), c.req.param('chatId'), c.req.param('noteId')),
    );
  });
  app.post('/api/v1/chats/:chatId/knowledge/notes', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.saveNote(principal(c.env.principal), c.req.param('chatId'), await jsonBody(c)),
    );
  });
  app.post(
    '/api/v1/chats/:chatId/knowledge/notes/:noteId/forget',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = memory();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.forgetNote(
          principal(c.env.principal),
          c.req.param('chatId'),
          c.req.param('noteId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post(
    '/api/v1/chats/:chatId/knowledge/notes/:noteId/share',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = memory();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.shareNote(
          principal(c.env.principal),
          c.req.param('chatId'),
          c.req.param('noteId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post('/api/v1/chats/:chatId/knowledge/restore', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.restoreKnowledge(
        principal(c.env.principal),
        c.req.param('chatId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/chats/:chatId/knowledge/rebuild', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(c, await ops.rebuildKnowledge(principal(c.env.principal), c.req.param('chatId')));
  });
  app.get('/api/v1/skills', async (c) => {
    const ops = memory();
    return reply(
      c,
      await ops.readSkills(principal(c.env.principal), uniqueQuery(c.req.url, ['bot', 'chat'])),
    );
  });
  app.post('/api/v1/skills/change', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(c, await ops.changeSkill(principal(c.env.principal), await jsonBody(c)));
  });
  app.get('/api/v1/skills/mine', async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(c, await ops.listMySkills(principal(c.env.principal)));
  });
  app.post('/api/v1/skills/mine', bodyLimit(skillBody), async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(c, await ops.createMySkill(principal(c.env.principal), await jsonBody(c)), 201);
  });
  app.post('/api/v1/skills/mine/parse', bodyLimit(skillBody), async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(c, await ops.parseSkill(principal(c.env.principal), await jsonBody(c)));
  });
  app.post(
    '/api/v1/skills/mine/import',
    bodyLimit({ maxSize: SKILL_IMPORT_MAX_BYTES }),
    async (c) => {
      const ops = memory();
      noQuery(c.req.url);
      if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/zip')
        return c.json(
          {
            error: {
              code: 'unsupported_media',
              message: 'Expected a zip file.',
              retryable: false,
              requestId: c.get('requestId'),
              outcome: 'not_accepted',
            },
          },
          415,
        );
      return reply(
        c,
        await ops.importSkill(principal(c.env.principal), Buffer.from(await c.req.arrayBuffer())),
      );
    },
  );
  app.get('/api/v1/skills/mine/:skillId', async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(c, await ops.readMySkill(principal(c.env.principal), c.req.param('skillId')));
  });
  app.post('/api/v1/skills/mine/:skillId/update', bodyLimit(skillBody), async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.updateMySkill(
        principal(c.env.principal),
        c.req.param('skillId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/skills/mine/:skillId/state', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.stateMySkill(principal(c.env.principal), c.req.param('skillId'), await jsonBody(c)),
    );
  });
  app.post('/api/v1/skills/mine/:skillId/scope', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.scopeMySkill(principal(c.env.principal), c.req.param('skillId'), await jsonBody(c)),
    );
  });
  app.post('/api/v1/skill-drafts/:draftId/approve', bodyLimit(skillBody), async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.approveSkillDraft(
        principal(c.env.principal),
        c.req.param('draftId'),
        await jsonBody(c),
      ),
    );
  });
  app.post('/api/v1/skill-drafts/:draftId/reject', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = memory();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.rejectSkillDraft(
        principal(c.env.principal),
        c.req.param('draftId'),
        await jsonBody(c),
      ),
    );
  });
  app.post(
    '/api/v1/constraint-proposals/:proposalId/decision',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = memory();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.decideConstraintProposal(
          principal(c.env.principal),
          c.req.param('proposalId'),
          await jsonBody(c),
        ),
      );
    },
  );
}
