import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { settings as contract } from '../../contracts/index.ts';

import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { SettingsApplication } from '../application/index.ts';
import type { Environment } from './route-context.ts';
export {
  SETTINGS_OUTPUTS,
  SETTINGS_INPUTS,
  SETTINGS_ENVELOPES,
  settingsPaths,
} from './settings-openapi.ts';
export type SettingsRouteContext = {
  application: Partial<SettingsApplication>;
  principal: (value: Principal | undefined) => Principal;
  reply: (c: Context<Environment>, data: unknown, status?: 200 | 201 | 202) => Response;
  noQuery: (url: string) => void;
  uniqueQuery: (url: string, allowed: readonly string[]) => Record<string, string>;
  jsonBody: (c: Context<Environment>) => Promise<unknown>;
};

const RECORDING_ARRIVAL_MS = 30_000;

export function registerSettingsRoutes(app: Hono<Environment>, ctx: SettingsRouteContext) {
  const { application, principal, reply, noQuery, uniqueQuery, jsonBody } = ctx;
  const settings = () => {
    if (!application.readConnection || !application.readMediaImage || !application.readHtmlCard)
      throw new ApplicationFailure('unavailable', 'Settings are unavailable.');
    return application as Required<SettingsApplication>;
  };
  const small = bodyLimit({ maxSize: 65536 });
  const who = (c: Context<Environment>) => principal(c.env.principal);
  const read = (
    path: string,
    run: (ops: Required<SettingsApplication>, who: Principal) => Promise<unknown>,
  ) =>
    app.get(path, async (c) => {
      const ops = settings();
      noQuery(c.req.url);
      return reply(c, await run(ops, who(c)));
    });
  const write = (
    path: string,
    run: (
      ops: Required<SettingsApplication>,
      who: Principal,
      params: Record<string, string>,
      body: unknown,
    ) => Promise<unknown>,
  ) =>
    app.post(path, small, async (c) => {
      const ops = settings();
      noQuery(c.req.url);
      return reply(c, await run(ops, who(c), c.req.param(), await jsonBody(c)));
    });

  read('/api/v1/settings/connection', (ops, p) => ops.readConnection(p));
  write('/api/v1/settings/timezone', (ops, p, _, body) => ops.setTimezone(p, body));
  write('/api/v1/settings/view', (ops, p, _, body) => ops.setViewSettings(p, body));
  write('/api/v1/chats/:chatId/setting-cards/:cardId/answer', (ops, p, a, body) =>
    ops.answerSettingCard(p, a.chatId!, a.cardId!, body),
  );
  write('/api/v1/chats/:chatId/setting-cards/:cardId/cancel', (ops, p, a, body) =>
    ops.cancelSettingCard(p, a.chatId!, a.cardId!, body),
  );
  write('/api/v1/preferences/change', (ops, p, _, body) => ops.changePreference(p, body));
  write('/api/v1/preferences/undo', (ops, p, _, body) => ops.undoPreference(p, body));
  write('/api/v1/preferences/bots-model', (ops, p, _, body) => ops.applyBotsModel(p, body));
  write('/api/v1/preferences/bots-model/undo', (ops, p, _, body) => ops.undoBotsModel(p, body));
  write('/api/v1/chats/:chatId/questions/:questionId/answer', (ops, p, a, body) =>
    ops.answerQuestion(p, a.chatId!, a.questionId!, body),
  );
  write('/api/v1/chats/:chatId/onboarding', (ops, p, a, body) =>
    ops.stepOnboarding(p, a.chatId!, body),
  );
  read('/api/v1/voice', (ops, p) => ops.readVoice(p));
  write('/api/v1/voice/settings', (ops, p, _, body) => ops.setVoiceSettings(p, body));
  write('/api/v1/voice/keys', (ops, p, _, body) => ops.setVoiceKey(p, body));
  write('/api/v1/voice/keys/remove', (ops, p, _, body) => ops.removeVoiceKey(p, body));
  write('/api/v1/voice/providers', (ops, p, _, body) => ops.saveVoiceProvider(p, body));
  write('/api/v1/voice/providers/remove', (ops, p, _, body) => ops.removeVoiceProvider(p, body));
  read('/api/v1/web-search', (ops, p) => ops.readWebSearch(p));
  write('/api/v1/web-search/key', (ops, p, _, body) => ops.setSearchKey(p, body));
  write('/api/v1/web-search/key/remove', (ops, p, _, body) => ops.removeSearchKey(p, body));
  read('/api/v1/managed-connections', (ops, p) => ops.readManagedConnections(p));
  write('/api/v1/managed-connections', (ops, p, _, body) => ops.changeManagedConnection(p, body));
  read('/api/v1/mcp-servers', (ops, p) => ops.readMcpServers(p));
  write('/api/v1/mcp-servers', (ops, p, _, body) => ops.changeMcpServer(p, body));
  read('/api/v1/outside-services', (ops, p) => ops.readOutsideServices(p));
  read('/api/v1/home-assistant', (ops, p) => ops.readHomeAssistant(p));
  write('/api/v1/home-assistant/connect', (ops, p, _, body) => ops.connectHomeAssistant(p, body));
  write('/api/v1/home-assistant/remove', (ops, p, _, body) => ops.removeHomeAssistant(p, body));
  read('/api/v1/apple-health', (ops, p) => ops.readAppleHealth(p));
  write('/api/v1/apple-health/config', (ops, p, _, body) => ops.configureAppleHealth(p, body));
  write('/api/v1/apple-health/webhook/rotate', (ops, p, _, body) =>
    ops.rotateAppleHealthWebhook(p, body),
  );
  write('/api/v1/apple-health/webhook/revoke', (ops, p, _, body) =>
    ops.revokeAppleHealthWebhook(p, body),
  );
  write('/api/v1/apple-health/disconnect', (ops, p, _, body) => ops.disconnectAppleHealth(p, body));
  write('/api/v1/apple-health/checkpoint-rebase', (ops, p, _, body) =>
    ops.rebaseAppleHealthCheckpoint(p, body),
  );
  read('/api/v1/whatsapp', (ops, p) => ops.readWhatsApp(p));
  write('/api/v1/whatsapp/pair', (ops, p, _, body) => ops.pairWhatsApp(p, body));
  write('/api/v1/whatsapp/recipient', (ops, p, _, body) => ops.setWhatsAppRecipient(p, body));
  write('/api/v1/whatsapp/test', (ops, p, _, body) => ops.testWhatsApp(p, body));
  write('/api/v1/whatsapp/disconnect', (ops, p, _, body) => ops.disconnectWhatsApp(p, body));
  app.post(
    '/api/v1/apple-health/sync-pages',
    bodyLimit({ maxSize: 2 * 1024 * 1024 }),
    async (c) => {
      const ops = settings();
      noQuery(c.req.url);
      return reply(c, await ops.syncAppleHealthPages(who(c), await jsonBody(c)));
    },
  );
  app.get('/api/v1/doctor', async (c) => {
    const ops = settings();
    return reply(c, await ops.readDoctor(who(c), uniqueQuery(c.req.url, ['status', 'cursor'])));
  });
  app.get('/api/v1/doctor/case', async (c) => {
    const ops = settings();
    return reply(c, await ops.readDoctorCase(who(c), uniqueQuery(c.req.url, ['id'])));
  });
  write('/api/v1/doctor/run', (ops, p, _, body) => ops.runDoctor(p, body));
  write('/api/v1/connectors/check', (ops, p, _, body) => ops.recheckConnector(p, body));
  write('/api/v1/connectors/check/dismiss', (ops, p, _, body) => ops.dismissConnector(p, body));
  write('/api/v1/doctor/settings', (ops, p, _, body) => ops.setDoctor(p, body));
  write('/api/v1/chats/:chatId/doctor/skip', (ops, p, a, body) =>
    ops.skipDoctorRetry(p, a.chatId!, body),
  );

  const tooLong = (c: Context<Environment>) =>
    c.json(
      {
        error: {
          code: 'payload_too_large',
          reason: 'too_large',
          message: 'That recording is too long. Keep it under two minutes.',
          retryable: false,
          requestId: c.get('requestId'),
          outcome: 'not_accepted',
        },
      },
      413,
    );
  app.post(
    '/api/v1/voice/transcribe',
    bodyLimit({ maxSize: contract.VOICE_MAX_AUDIO_BYTES, onError: tooLong }),
    async (c) => {
      const ops = settings();
      const query = uniqueQuery(c.req.url, ['chat', 'provider']);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const arrival = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new ApplicationFailure(
                'invalid_input',
                'That recording took too long to arrive. Try again.',
                'not_accepted',
                'timeout',
              ),
            ),
          RECORDING_ARRIVAL_MS,
        );
      });
      let bytes: ArrayBuffer;
      try {
        bytes = await Promise.race([c.req.arrayBuffer(), arrival]);
      } finally {
        clearTimeout(timer);
      }
      return reply(
        c,
        await ops.transcribe(who(c), {
          query,
          context: c.req.header('x-botroom-context'),
          bytes: Buffer.from(bytes),
          type: c.req.header('content-type'),
          signal: c.req.raw.signal,
        }),
      );
    },
  );
  app.post('/api/v1/voice/speak', small, async (c) => {
    const ops = settings();
    const answer = await ops.speak(who(c), {
      query: uniqueQuery(c.req.url, ['chat']),
      context: c.req.header('x-botroom-context'),
      body: await jsonBody(c),
      signal: c.req.raw.signal,
    });
    if (answer.browser) return reply(c, answer);
    return new Response(new Uint8Array(answer.bytes), {
      status: 200,
      headers: {
        'Content-Type': answer.type,
        'Content-Length': String(answer.bytes.length),
        'Cache-Control': 'no-store',
        'X-Botroom-Voice': answer.provider,
      },
    });
  });
  app.post('/api/v1/voice/prepare', small, async (c) => {
    const ops = settings();
    return reply(
      c,
      await ops.prepareVoice(who(c), {
        query: uniqueQuery(c.req.url, ['chat']),
        context: c.req.header('x-botroom-context'),
        body: await jsonBody(c),
        signal: c.req.raw.signal,
      }),
    );
  });

  app.get('/api/v1/media/image', async (c) => {
    const ops = settings();
    const image = await ops.readMediaImage(who(c), uniqueQuery(c.req.url, ['u', 's', 'dl']));
    return new Response(new Uint8Array(image.bytes), {
      status: 200,
      headers: {
        'Content-Type': image.type,
        'Content-Length': String(image.bytes.length),
        'Cache-Control': 'private, max-age=600',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Disposition': image.download ? `attachment; filename="${image.name}"` : 'inline',
      },
    });
  });
  app.get('/api/v1/media/favicon', async (c) => {
    const ops = settings();
    const icon = await ops.readMediaFavicon(who(c), uniqueQuery(c.req.url, ['h', 's']));
    return new Response(new Uint8Array(icon.bytes), {
      status: 200,
      headers: {
        'Content-Type': icon.type,
        'Content-Length': String(icon.bytes.length),
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    });
  });
  app.get('/api/v1/chats/:chatId/html-card', async (c) => {
    const ops = settings();
    const destination = c.req.header('sec-fetch-dest');
    if (destination !== undefined && destination !== 'iframe')
      throw new ApplicationFailure('invalid_input', 'A card opens inside its chat.');
    const card = await ops.readHtmlCard(
      who(c),
      c.req.param('chatId'),
      uniqueQuery(c.req.url, ['call', 'theme', 'accent']),
    );
    return new Response(new Uint8Array(card.document), {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': String(card.document.length),
        'Content-Security-Policy': card.csp,
        'X-Frame-Options': 'SAMEORIGIN',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Permissions-Policy': 'microphone=(), camera=(), geolocation=()',
      },
    });
  });
}
