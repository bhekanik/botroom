import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { envelope, outboundPhone } from '../../contracts/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { OutboundPhoneApplication } from '../application/index.ts';
import { operationBuilder, pathParameter, queryParameter } from './openapi-operation.ts';
import type { Application, Environment, HttpRouteContext } from './route-context.ts';

export const OUTBOUND_PHONE_OUTPUTS = {
  OutboundPhoneCapabilities: outboundPhone.OutboundPhoneCapabilities,
  OutboundPhoneNumber: outboundPhone.OutboundPhoneNumber,
  OutboundPhoneNumberList: outboundPhone.OutboundPhoneNumberList,
  OutboundPhoneSettings: outboundPhone.OutboundPhoneSettings,
  AgentPhoneSignUpReceipt: outboundPhone.AgentPhoneSignUpReceipt,
  OutboundCallTurn: outboundPhone.OutboundCallTurn,
  OutboundCallRecord: outboundPhone.OutboundCallRecord,
  OutboundCallList: outboundPhone.OutboundCallList,
  OutboundCallControlled: outboundPhone.OutboundCallControlled,
};

export const OUTBOUND_PHONE_INPUTS = {
  OutboundPhoneSettingsUpdate: outboundPhone.OutboundPhoneSettingsUpdate,
  OutboundPhoneKeySet: outboundPhone.OutboundPhoneKeySet,
  OutboundPhoneKeyRemove: outboundPhone.OutboundPhoneKeyRemove,
  AgentPhoneSignUpInput: outboundPhone.AgentPhoneSignUpInput,
  AgentPhoneVerifyInput: outboundPhone.AgentPhoneVerifyInput,
  OutboundCallRefresh: outboundPhone.OutboundCallRefresh,
  OutboundCallControl: outboundPhone.OutboundCallControl,
};

export const OUTBOUND_PHONE_ENVELOPES = Object.fromEntries(
  Object.entries(OUTBOUND_PHONE_OUTPUTS).map(([name, schema]) => [
    `${name}Envelope`,
    envelope(schema),
  ]),
);

export function registerOutboundPhoneRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, principal, uniqueQuery, noQuery, jsonBody, reply } = ctx;
  const ops = () => {
    if (
      !application.readPhoneSettings ||
      !application.updatePhoneSettings ||
      !application.setPhoneApiKey ||
      !application.removePhoneApiKey ||
      !application.signUpAgentPhone ||
      !application.verifyAgentPhone ||
      !application.listPhoneNumbers ||
      !application.listOutboundCalls ||
      !application.refreshOutboundCall ||
      !application.controlOutboundCall
    ) {
      throw new ApplicationFailure('unavailable', 'Outbound phone calling is unavailable.');
    }
    return application as Application & Required<OutboundPhoneApplication>;
  };

  app.get('/api/v1/phone/settings', async (c) => {
    noQuery(c.req.url);
    return reply(c, await ops().readPhoneSettings(principal(c.env.principal)));
  });

  app.post('/api/v1/phone/settings', bodyLimit({ maxSize: 8192 }), async (c) => {
    noQuery(c.req.url);
    return reply(c, await ops().updatePhoneSettings(principal(c.env.principal), await jsonBody(c)));
  });

  app.post('/api/v1/phone/key', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(c, await ops().setPhoneApiKey(principal(c.env.principal), await jsonBody(c)));
  });

  app.post('/api/v1/phone/key/delete', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(c, await ops().removePhoneApiKey(principal(c.env.principal), await jsonBody(c)));
  });

  app.post('/api/v1/phone/agentphone/signup', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(c, await ops().signUpAgentPhone(principal(c.env.principal), await jsonBody(c)));
  });

  app.post('/api/v1/phone/agentphone/verify', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(c, await ops().verifyAgentPhone(principal(c.env.principal), await jsonBody(c)));
  });

  app.get('/api/v1/phone/numbers', async (c) => {
    noQuery(c.req.url);
    return reply(c, await ops().listPhoneNumbers(principal(c.env.principal)));
  });

  app.get('/api/v1/phone/calls', async (c) => {
    const query = uniqueQuery(c.req.url, ['botId']);
    return reply(c, await ops().listOutboundCalls(principal(c.env.principal), query));
  });

  app.post('/api/v1/phone/calls/:callId/refresh', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await ops().refreshOutboundCall(
        principal(c.env.principal),
        c.req.param('callId'),
        await jsonBody(c),
      ),
    );
  });

  app.post('/api/v1/phone/calls/:callId/control', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await ops().controlOutboundCall(
        principal(c.env.principal),
        c.req.param('callId'),
        await jsonBody(c),
      ),
    );
  });
}

export function outboundPhonePaths(json: (name: string) => unknown) {
  const operation = operationBuilder(json);
  const callId = pathParameter('callId');
  return {
    '/api/v1/phone/settings': {
      get: operation(
        'phone.settings.read',
        "The signed-in account's outbound phone configuration and provider capabilities",
        'OutboundPhoneSettings',
        { refusals: ['400', '401', '403'] },
      ),
      post: operation(
        'phone.settings.update',
        'Update outbound phone provider, transfer number, caller ID, or AI disclosure prefix',
        'OutboundPhoneSettings',
        { body: 'OutboundPhoneSettingsUpdate', refusals: ['400', '401', '403'] },
      ),
    },
    '/api/v1/phone/key': {
      post: operation(
        'phone.key.set',
        'Save an encrypted outbound phone provider API key and inspect starter phone details',
        'OutboundPhoneSettings',
        { body: 'OutboundPhoneKeySet', refusals: ['400', '401', '403'] },
      ),
    },
    '/api/v1/phone/key/delete': {
      post: operation(
        'phone.key.remove',
        'Remove the saved outbound phone provider API key for this account',
        'OutboundPhoneSettings',
        { body: 'OutboundPhoneKeyRemove', refusals: ['400', '401', '403'] },
      ),
    },
    '/api/v1/phone/agentphone/signup': {
      post: operation(
        'phone.agentphone.signup',
        'Start 2-step AgentPhone email OTP signup to provision a starter number',
        'AgentPhoneSignUpReceipt',
        { body: 'AgentPhoneSignUpInput', refusals: ['400', '401', '403'] },
      ),
    },
    '/api/v1/phone/agentphone/verify': {
      post: operation(
        'phone.agentphone.verify',
        'Complete 2-step AgentPhone OTP verification and store the returned API key encrypted',
        'OutboundPhoneSettings',
        { body: 'AgentPhoneVerifyInput', refusals: ['400', '401', '403'] },
      ),
    },
    '/api/v1/phone/numbers': {
      get: operation(
        'phone.numbers.list',
        'Available outbound caller-ID phone numbers on the connected provider (including BYOC numbers in Vapi)',
        'OutboundPhoneNumberList',
        { refusals: ['400', '401', '403'] },
      ),
    },
    '/api/v1/phone/calls': {
      get: operation(
        'phone.calls.list',
        'Active and recent outbound phone calls placed for this account',
        'OutboundCallList',
        { parameters: [queryParameter('botId')], refusals: ['400', '401', '403', '404'] },
      ),
    },
    '/api/v1/phone/calls/{callId}/refresh': {
      post: operation(
        'phone.calls.refresh',
        'Refresh status and transcript for one outbound phone call from the provider',
        'OutboundCallRecord',
        {
          parameters: [callId],
          body: 'OutboundCallRefresh',
          refusals: ['400', '401', '403', '404'],
        },
      ),
    },
    '/api/v1/phone/calls/{callId}/control': {
      post: operation(
        'phone.calls.control',
        'Control an active outbound phone call (hangup, takeover transfer, or mid-call steer)',
        'OutboundCallControlled',
        {
          parameters: [callId],
          body: 'OutboundCallControl',
          refusals: ['400', '401', '403', '404'],
        },
      ),
    },
  };
}
