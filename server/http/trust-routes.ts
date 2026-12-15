import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import { ApplicationFailure } from '../access/index.ts';

import type {
  TrustApplication,
  VaultApplication,
  AccountApplication,
} from '../application/index.ts';

import type { Environment, HttpRouteContext } from './route-context.ts';
export function registerTrustRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, principal, noQuery, jsonBody, reply } = ctx;
  const trustOps = () => {
    if (!application.readTrust || !application.saveRule || !application.decideCard)
      throw new ApplicationFailure('unavailable', 'Trust is unavailable.');
    return application as typeof application & Required<TrustApplication>;
  };
  const vaultOps = () => {
    if (!application.readVault || !application.addSecret)
      throw new ApplicationFailure('unavailable', 'The vault is unavailable.');
    return application as typeof application & Required<VaultApplication>;
  };
  const accountOps = () => {
    if (
      !application.listTokens ||
      !application.createToken ||
      !application.revokeToken ||
      !application.listSessions ||
      !application.revokeSession
    )
      throw new ApplicationFailure('unavailable', 'Tokens are unavailable.');
    return application as typeof application & Required<AccountApplication>;
  };
  app.get('/api/v1/trust', async (c) => {
    const ops = trustOps();
    noQuery(c.req.url);
    return reply(c, await ops.readTrust(principal(c.env.principal)));
  });
  app.get('/api/v1/trust/computers', async (c) => {
    const ops = trustOps();
    noQuery(c.req.url);
    return reply(c, await ops.readTrustComputers(principal(c.env.principal)));
  });
  app.post('/api/v1/trust/capabilities', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = trustOps();
    noQuery(c.req.url);
    return reply(c, await ops.grantCapability(principal(c.env.principal), await jsonBody(c)), 201);
  });
  app.post(
    '/api/v1/trust/capabilities/:capabilityId/revoke',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = trustOps();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.revokeCapability(
          principal(c.env.principal),
          c.req.param('capabilityId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.post('/api/v1/policy/rules', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = trustOps();
    noQuery(c.req.url);
    return reply(c, await ops.saveRule(principal(c.env.principal), await jsonBody(c)));
  });
  app.post('/api/v1/policy/rules/:ruleId/revoke', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = trustOps();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.revokeRule(principal(c.env.principal), c.req.param('ruleId'), await jsonBody(c)),
    );
  });
  app.post('/api/v1/policy/auto-review', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = trustOps();
    noQuery(c.req.url);
    return reply(c, await ops.setAutoReview(principal(c.env.principal), await jsonBody(c)));
  });
  app.post('/api/v1/policy/test', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = trustOps();
    noQuery(c.req.url);
    return reply(c, await ops.testEffect(principal(c.env.principal), await jsonBody(c)));
  });
  app.post('/api/v1/policy-cards/:cardId/decision', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = trustOps();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.decideCard(principal(c.env.principal), c.req.param('cardId'), await jsonBody(c)),
    );
  });
  app.post('/api/v1/policy-cards/:cardId/narrow', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = trustOps();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.narrowCard(principal(c.env.principal), c.req.param('cardId'), await jsonBody(c)),
    );
  });
  app.post(
    '/api/v1/computers/:workerId/access-grants/revoke',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = trustOps();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.revokeAccessGrant(
          principal(c.env.principal),
          c.req.param('workerId'),
          await jsonBody(c),
        ),
      );
    },
  );
  app.get('/api/v1/vault', async (c) => {
    const ops = vaultOps();
    noQuery(c.req.url);
    return reply(c, await ops.readVault(principal(c.env.principal)));
  });
  app.post('/api/v1/vault/secrets', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = vaultOps();
    noQuery(c.req.url);
    return reply(c, await ops.addSecret(principal(c.env.principal), await jsonBody(c)));
  });
  app.post('/api/v1/vault/secrets/:name/update', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = vaultOps();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.updateSecret(principal(c.env.principal), c.req.param('name'), await jsonBody(c)),
    );
  });
  app.post('/api/v1/vault/secrets/:name/replace', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = vaultOps();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.replaceSecret(principal(c.env.principal), c.req.param('name'), await jsonBody(c)),
    );
  });
  app.post('/api/v1/vault/secrets/:name/delete', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = vaultOps();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.deleteSecret(principal(c.env.principal), c.req.param('name'), await jsonBody(c)),
    );
  });
  app.post(
    '/api/v1/credential-requests/:requestId/answer',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = vaultOps();
      noQuery(c.req.url);
      const body = await jsonBody(c);
      const surface = c.req.header('x-botroom-surface');
      const bodyChatId =
        body &&
        typeof body === 'object' &&
        typeof (body as { chatId?: unknown }).chatId === 'string'
          ? (body as { chatId: string }).chatId
          : null;
      if (surface && bodyChatId) ctx.application.noteClientSurface?.(bodyChatId, surface);
      return reply(
        c,
        await ops.answerCredentialRequest(
          principal(c.env.principal),
          c.req.param('requestId'),
          body,
        ),
      );
    },
  );
  app.get('/api/v1/tokens', async (c) => {
    const ops = accountOps();
    noQuery(c.req.url);
    return reply(c, await ops.listTokens(principal(c.env.principal)));
  });
  app.post('/api/v1/tokens', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = accountOps();
    noQuery(c.req.url);
    return reply(c, await ops.createToken(principal(c.env.principal), await jsonBody(c)), 201);
  });
  app.post('/api/v1/tokens/:tokenId/revoke', bodyLimit({ maxSize: 65536 }), async (c) => {
    const ops = accountOps();
    noQuery(c.req.url);
    return reply(
      c,
      await ops.revokeToken(principal(c.env.principal), c.req.param('tokenId'), await jsonBody(c)),
    );
  });
  app.get('/api/v1/account/sessions', async (c) => {
    const ops = accountOps();
    noQuery(c.req.url);
    return reply(c, await ops.listSessions(principal(c.env.principal)));
  });
  app.post(
    '/api/v1/account/sessions/:sessionId/revoke',
    bodyLimit({ maxSize: 65536 }),
    async (c) => {
      const ops = accountOps();
      noQuery(c.req.url);
      return reply(
        c,
        await ops.revokeSession(
          principal(c.env.principal),
          c.req.param('sessionId'),
          await jsonBody(c),
        ),
      );
    },
  );
}
