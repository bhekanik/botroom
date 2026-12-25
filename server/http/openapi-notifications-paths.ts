import { botIdParameter, operationBuilder } from './openapi-operation.ts';
export function notificationPaths(json: (name: string) => unknown) {
  return {
    '/api/v1/attention': {
      get: {
        operationId: 'attention.read',
        parameters: ['chat', 'window'].map((name) => ({
          name,
          in: 'query',
          schema: { type: 'string' },
        })),
        responses: {
          '200': {
            description:
              'The attention list for this account: what waits on a person, what failed, the replies not yet seen, and what changed while they were away. `unread` and `received` cover the chat named by `chat`',
            content: json('AttentionEnvelope'),
          },
          '404': { description: 'The chat does not exist, or this caller may not see it' },
        },
      },
    },
    '/api/v1/attention/receipts': {
      post: {
        operationId: 'attention.receipt',
        requestBody: { required: true, content: json('AttentionReceiptInput') },
        responses: {
          '200': {
            description: 'The replies were on screen; a repeat changes nothing',
            content: json('AttentionSavedEnvelope'),
          },
          '409': {
            description: "The body's context is not this session's: reload and send again",
          },
        },
      },
    },
    '/api/v1/attention/read-through': {
      post: {
        operationId: 'attention.readThrough',
        requestBody: { required: true, content: json('AttentionReadThroughInput') },
        responses: {
          '200': {
            description:
              'Every unread reply up to `through` is marked; a failure and anything newer never is. A repeat marks 0',
            content: json('ReadThroughEnvelope'),
          },
          '409': { description: 'Stale context' },
        },
      },
    },
    '/api/v1/attention/seen': {
      post: {
        operationId: 'attention.seen',
        requestBody: { required: true, content: json('AttentionSeenInput') },
        responses: {
          '200': {
            description:
              'The person has the failed run, or the job, in front of them. `saved: false` for a run that has not failed',
            content: json('AttentionSavedEnvelope'),
          },
          '409': { description: 'Stale context' },
        },
      },
    },
    '/api/v1/attention/present': {
      post: {
        operationId: 'attention.present',
        requestBody: { required: true, content: json('AttentionPresentInput') },
        responses: {
          '200': {
            description:
              'Which chat this view shows, visible and focused, or none. Counts for 60 seconds',
            content: json('AttentionSavedEnvelope'),
          },
          '409': { description: 'Stale context' },
        },
      },
    },
    '/api/v1/bots/{botId}/roster': {
      post: operationBuilder(json)(
        'bot.roster.update',
        'This account’s pin preference for a visible bot',
        'BotRosterUpdated',
        {
          parameters: [botIdParameter],
          body: 'BotRosterUpdate',
          refusals: ['400', '401', '403', '404', '409'],
        },
      ),
    },
    '/api/v1/bots/{botId}/notifications': {
      post: operationBuilder(json)(
        'bot.notifications.update',
        'This account’s notification preference for this bot',
        'BotNotificationsUpdated',
        {
          parameters: [botIdParameter],
          body: 'BotNotificationsUpdate',
          refusals: ['400', '401', '403', '404'],
        },
      ),
    },
    '/api/v1/bots/{botId}/calls': {
      get: operationBuilder(json)(
        'bot.calls.list',
        'Recent calls placed to or from this bot on this account',
        'BotCallsList',
        {
          parameters: [botIdParameter],
          refusals: ['401', '403', '404'],
        },
      ),
      post: operationBuilder(json)(
        'bot.calls.update',
        'Whether this bot rings the person’s iPhone when it needs them or has an urgent alert',
        'BotCallsUpdated',
        {
          parameters: [botIdParameter],
          body: 'BotCallsUpdate',
          refusals: ['400', '401', '403', '404'],
        },
      ),
    },
    '/api/v1/bots/{botId}/voice': {
      post: operationBuilder(json)(
        'bot.voice.update',
        'This account’s speech voice override for this bot, or null to use the account default',
        'BotVoiceUpdated',
        {
          parameters: [botIdParameter],
          body: 'BotVoiceUpdate',
          refusals: ['400', '401', '403', '404', '503'],
        },
      ),
    },
    '/api/v1/account/calls': {
      post: operationBuilder(json)(
        'account.calls.update',
        'Whether bots may ring this account’s iPhones',
        'AccountCallsUpdated',
        {
          body: 'AccountCallsUpdate',
          refusals: ['400', '401', '403'],
        },
      ),
    },
    '/api/v1/calls/active': {
      get: operationBuilder(json)(
        'calls.active',
        'The currently ringing or answered call on this account, if any',
        'CallActiveRead',
        { refusals: ['401', '403'] },
      ),
    },
    '/api/v1/calls/start': {
      post: operationBuilder(json)(
        'calls.start',
        'Start a live outgoing call to a bot',
        'CallStarted',
        {
          body: 'CallStart',
          status: '201',
          refusals: ['400', '401', '403', '404', '409'],
        },
      ),
    },
    '/api/v1/calls/{callId}': {
      get: operationBuilder(json)(
        'calls.read',
        'Read the current state of one call on this account',
        'CallRead',
        {
          parameters: [{ name: 'callId', in: 'path', required: true, schema: { type: 'string' } }],
          refusals: ['401', '403', '404'],
        },
      ),
    },
    '/api/v1/calls/{callId}/ringing': {
      post: operationBuilder(json)(
        'calls.ringing',
        'Confirm that CallKit began ringing this call on an iPhone',
        'CallUpdated',
        {
          parameters: [{ name: 'callId', in: 'path', required: true, schema: { type: 'string' } }],
          body: 'CallDeviceInput',
          refusals: ['400', '401', '403', '404'],
        },
      ),
    },
    '/api/v1/calls/{callId}/answer': {
      post: operationBuilder(json)(
        'calls.answer',
        'Claim an incoming call on the answering device (first device wins)',
        'CallAnswered',
        {
          parameters: [{ name: 'callId', in: 'path', required: true, schema: { type: 'string' } }],
          body: 'CallAnswer',
          refusals: ['400', '401', '403', '404'],
        },
      ),
    },
    '/api/v1/calls/{callId}/decline': {
      post: operationBuilder(json)(
        'calls.decline',
        'Decline a ringing call (no fallback push)',
        'CallUpdated',
        {
          parameters: [{ name: 'callId', in: 'path', required: true, schema: { type: 'string' } }],
          body: 'CallDeviceInput',
          refusals: ['400', '401', '403', '404'],
        },
      ),
    },
    '/api/v1/calls/{callId}/unanswered': {
      post: operationBuilder(json)(
        'calls.unanswered',
        'Report that a call rang without being answered (triggers ordinary push fallback)',
        'CallUpdated',
        {
          parameters: [{ name: 'callId', in: 'path', required: true, schema: { type: 'string' } }],
          body: 'CallDeviceInput',
          refusals: ['400', '401', '403', '404'],
        },
      ),
    },
    '/api/v1/calls/{callId}/end': {
      post: operationBuilder(json)('calls.end', 'End a live call', 'CallUpdated', {
        parameters: [{ name: 'callId', in: 'path', required: true, schema: { type: 'string' } }],
        body: 'CallEndInput',
        refusals: ['400', '401', '403', '404'],
      }),
    },
    '/api/v1/devices': {
      get: operationBuilder(json)('devices.read', 'This account’s registered apps', 'DeviceList', {
        refusals: ['401', '403', '503'],
      }),
      post: {
        ...operationBuilder(json)(
          'devices.register',
          'An app linked to this signed-in session',
          'DeviceRegistered',
          {
            body: 'DeviceRegister',
            status: '201',
            refusals: ['400', '401', '403', '422', '503'],
          },
        ),
        responses: {
          '200': {
            description: 'An existing device refreshed',
            content: json('DeviceRegisteredEnvelope'),
          },
          '201': {
            description: 'A device registered',
            content: json('DeviceRegisteredEnvelope'),
          },
          ...Object.fromEntries(
            ['400', '401', '403', '422', '503'].map((code) => [
              code,
              { description: 'Device registration refused', content: json('ErrorEnvelope') },
            ]),
          ),
        },
      },
    },
    '/api/v1/devices/remove': {
      post: operationBuilder(json)(
        'devices.remove',
        'Only the caller’s device removed',
        'DeviceRemoved',
        { body: 'DeviceRemove', refusals: ['400', '401', '403', '503'] },
      ),
    },
    '/api/v1/devices/test': {
      post: operationBuilder(json)(
        'devices.test',
        'A test notification sent to this device',
        'DeviceTested',
        { body: 'DeviceTest', refusals: ['400', '401', '403', '503'] },
      ),
    },
    '/api/v1/live-activities': {
      post: operationBuilder(json)(
        'live-activities.register',
        'A Live Activity this server keeps current and ends',
        'LiveActivityRegistered',
        { body: 'LiveActivityRegister', refusals: ['400', '401', '403', '404', '503'] },
      ),
    },
    '/api/v1/live-activities/end': {
      post: operationBuilder(json)(
        'live-activities.end',
        'Only the caller’s Live Activity forgotten',
        'LiveActivityEnded',
        { body: 'LiveActivityEnd', refusals: ['400', '401', '403', '503'] },
      ),
    },
    '/api/v1/push': {
      get: {
        operationId: 'push.read',
        responses: {
          '200': {
            description: "The server's public key, which a browser needs to subscribe",
            content: json('PushKeyEnvelope'),
          },
        },
      },
    },
    '/api/v1/push/subscriptions': {
      post: {
        operationId: 'push.subscribe',
        requestBody: { required: true, content: json('PushSubscribe') },
        responses: {
          '200': {
            description: 'This browser is subscribed; one row per endpoint, ten per account',
            content: json('PushSubscribedEnvelope'),
          },
          '400': {
            description: 'An endpoint that is not a known push service, or keys that are not valid',
          },
        },
      },
    },
    '/api/v1/push/subscriptions/remove': {
      post: {
        operationId: 'push.unsubscribe',
        requestBody: { required: true, content: json('PushUnsubscribe') },
        responses: {
          '200': {
            description:
              "Only the caller's own row is removed; another account's endpoint is a no-op",
            content: json('PushSubscribedEnvelope'),
          },
        },
      },
    },
    '/api/v1/push/test': {
      post: {
        operationId: 'push.test',
        requestBody: { required: true, content: json('PushTest') },
        responses: {
          '200': {
            description: "A test notification to one of the caller's own devices",
            content: json('PushTestedEnvelope'),
          },
          '404': { description: 'This device is not set up for notifications' },
        },
      },
    },
  };
}
