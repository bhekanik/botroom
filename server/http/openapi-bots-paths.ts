import { botIdParameter } from './openapi-operation.ts';
export function botPaths(json: (name: string) => unknown) {
  return {
    '/api/v1/bots': {
      get: {
        operationId: 'bot.list',
        responses: {
          '200': {
            description: 'The bots this caller may see, with their face and activity',
            content: json('BotListEnvelope'),
          },
        },
      },
      post: {
        operationId: 'bot.create',
        requestBody: { required: true, content: json('BotCreate') },
        responses: {
          '201': {
            description: 'The new bot; its conversation is opened with desk.open',
            content: json('BotDetailEnvelope'),
          },
          '400': {
            description: 'The name is taken or the input is not one the server accepts',
            content: json('ErrorEnvelope'),
          },
        },
      },
    },
    '/api/v1/bots/suggest': {
      post: {
        operationId: 'bot.suggest',
        requestBody: { required: true, content: json('BotSuggest') },
        responses: {
          '200': {
            description:
              'A suggested role, focus options, and starting brief inferred from a candidate bot name',
            content: json('BotSuggestionEnvelope'),
          },
          '400': {
            description: 'The request body is not one the server accepts',
            content: json('ErrorEnvelope'),
          },
        },
      },
    },
    '/api/v1/bots/{botId}': {
      get: {
        operationId: 'bot.read',
        parameters: [botIdParameter],
        responses: {
          '200': {
            description: "One bot. Its instructions and former names are the owner's to read",
            content: json('BotDetailEnvelope'),
          },
          '404': {
            description: 'No such bot, or one the caller may not see',
            content: json('ErrorEnvelope'),
          },
        },
      },
    },
    '/api/v1/bots/{botId}/rename': {
      post: {
        operationId: 'bot.rename',
        parameters: [botIdParameter],
        requestBody: { required: true, content: json('BotRename') },
        responses: {
          '200': {
            description:
              'Renamed, or unchanged when the name is the same; the old name stays as a former name',
            content: json('BotRenamedEnvelope'),
          },
        },
      },
    },
    '/api/v1/bots/{botId}/names/release': {
      post: {
        operationId: 'name.release',
        parameters: [botIdParameter],
        requestBody: { required: true, content: json('AliasRelease') },
        responses: {
          '200': {
            description: 'A former name another bot may now take',
            content: json('AliasReleasedEnvelope'),
          },
        },
      },
    },
    '/api/v1/bots/{botId}/mentions': {
      get: {
        operationId: 'mentions.read',
        parameters: [
          botIdParameter,
          { name: 'name', in: 'query', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'The places that still say a former name, with the exact text to review',
            content: json('MentionsEnvelope'),
          },
        },
      },
    },
    '/api/v1/bots/{botId}/mentions/apply': {
      post: {
        operationId: 'mentions.apply',
        parameters: [botIdParameter],
        requestBody: { required: true, content: json('MentionsApply') },
        responses: {
          '200': {
            description:
              'The reviewed mentions, updated; a text that changed since the review refuses the whole batch',
            content: json('MentionsAppliedEnvelope'),
          },
        },
      },
    },
    '/api/v1/bots/{botId}/face': {
      post: {
        operationId: 'face.set',
        parameters: [botIdParameter],
        requestBody: { required: true, content: json('FaceSet') },
        responses: {
          '200': {
            description:
              'The stored face, or the seeded one after a reset, with the audit id Undo needs',
            content: json('FaceEnvelope'),
          },
        },
      },
    },
    '/api/v1/bots/{botId}/delete': {
      post: {
        operationId: 'bot.delete',
        parameters: [botIdParameter],
        requestBody: { required: true, content: json('BotDelete') },
        responses: {
          '200': {
            description: 'The bot and everything that belongs to it, gone; what it cost stays',
            content: json('BotDeletedEnvelope'),
          },
          '503': {
            description:
              'Its work is still stopping or its computers could not be removed; nothing was deleted',
            content: json('ErrorEnvelope'),
          },
        },
      },
    },
    '/api/v1/bots/{botId}/conversation/clear': {
      post: {
        operationId: 'conversation.clear',
        parameters: [botIdParameter],
        requestBody: { required: true, content: json('ConversationClear') },
        responses: {
          '200': {
            description:
              'The conversation with this bot is empty and the bot, its memory, knowledge, schedules, work items and computer are as they were; a repeat of the same operationId returns the same answer and removes nothing sent since',
            content: json('ConversationClearedEnvelope'),
          },
          '409': {
            description: 'The operationId was used for something else',
            content: json('ErrorEnvelope'),
          },
          '503': {
            description: 'Its work is still stopping; nothing was cleared',
            content: json('ErrorEnvelope'),
          },
        },
      },
    },
    '/api/v1/bots/{botId}/export': {
      get: {
        operationId: 'bot.export',
        parameters: [botIdParameter],
        responses: {
          '200': {
            description: 'A Markdown copy of the bot, to keep before deleting it',
            content: { 'text/markdown': { schema: { type: 'string' } } },
          },
        },
      },
    },
    '/api/v1/bots/{botId}/share': {
      post: {
        operationId: 'bot.share',
        parameters: [botIdParameter],
        requestBody: { required: true, content: json('BotShare') },
        responses: {
          '200': {
            description:
              'Shared with, or taken back from, one person in this workspace; a repeat of the same operationId returns the same answer',
            content: json('BotSharedEnvelope'),
          },
        },
      },
    },
  };
}
