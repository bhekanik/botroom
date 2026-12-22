import {
  AppleHealth,
  AppleHealthConfigSet,
  AppleHealthDisconnect,
  AppleHealthRebaseInput,
  AppleHealthRebaseResult,
  AppleHealthSyncPagesInput,
  AppleHealthSyncPagesResult,
  AppleHealthWebhookRotated,
  WhatsApp,
  WhatsAppDisconnectInput,
  WhatsAppPairInput,
  WhatsAppRecipientInput,
  WhatsAppTestResult,
  envelope,
  settings as contract,
} from '../../contracts/index.ts';
import { voiceSettingsOpenApiPaths } from './settings-voice-openapi.ts';

export const SETTINGS_OUTPUTS = {
  ConnectorRechecked: contract.ConnectorRechecked,
  ConnectorDismissed: contract.ConnectorDismissed,
  Connection: contract.Connection,
  TimezoneSaved: contract.TimezoneSaved,
  ViewSettings: contract.ViewSettings,
  SettingCard: contract.SettingCard,
  SettingCardCancelled: contract.SettingCardCancelled,
  PreferenceChanged: contract.PreferenceChanged,
  PreferenceUndone: contract.PreferenceUndone,
  BotsModelApplied: contract.BotsModelApplied,
  QuestionAnswered: contract.QuestionAnswered,
  OnboardingStepped: contract.OnboardingStepped,
  Voice: contract.Voice,
  VoiceTranscript: contract.Transcript,
  BrowserVoice: contract.BrowserVoice,
  VoicePrepared: contract.VoicePrepared,
  WebSearch: contract.WebSearch,
  ManagedConnections: contract.ManagedConnections,
  ManagedConnectionReceipt: contract.ManagedConnectionReceipt,
  McpServers: contract.McpServers,
  McpServerReceipt: contract.McpServerReceipt,
  OutsideServices: contract.OutsideServices,
  HomeAssistant: contract.HomeAssistant,
  AppleHealth,
  AppleHealthWebhookRotated,
  AppleHealthSyncPagesResult,
  AppleHealthRebaseResult,
  WhatsApp,
  WhatsAppTestResult,
  Doctor: contract.Doctor,
  DoctorCase: contract.DoctorCase,
  DoctorRan: contract.DoctorRan,
  DoctorSettingsSaved: contract.DoctorSettingsSaved,
  DoctorSkipped: contract.DoctorSkipped,
};
export const SETTINGS_INPUTS = {
  ConnectorRecheck: contract.ConnectorRecheck,
  ConnectorDismiss: contract.ConnectorDismiss,
  TimezoneSet: contract.TimezoneSet,
  ViewSettingsSet: contract.ViewSettingsSet,
  SettingCardAnswer: contract.SettingCardAnswer,
  PreferenceChange: contract.PreferenceChange,
  PreferenceUndo: contract.PreferenceUndo,
  BotsModelApply: contract.BotsModelApply,
  BotsModelUndo: contract.BotsModelUndo,
  QuestionAnswer: contract.QuestionAnswer,
  OnboardingStep: contract.OnboardingStep,
  VoiceSettings: contract.VoiceSettings,
  VoiceKey: contract.VoiceKey,
  VoiceKeyRemove: contract.VoiceKeyRemove,
  VoiceProviderSave: contract.VoiceProviderSave,
  VoiceProviderRemove: contract.VoiceProviderRemove,
  VoiceSpeak: contract.VoiceSpeak,
  VoicePrepare: contract.VoicePrepare,
  WebSearchKey: contract.WebSearchKey,
  WebSearchKeyRemove: contract.WebSearchKeyRemove,
  ManagedConnectionChange: contract.ManagedConnectionChange,
  McpServerChange: contract.McpServerChange,
  HomeAssistantConnect: contract.HomeAssistantConnect,
  AppleHealthConfigSet,
  AppleHealthDisconnect,
  AppleHealthSyncPagesInput,
  AppleHealthRebaseInput,
  WhatsAppPairInput,
  WhatsAppRecipientInput,
  WhatsAppDisconnectInput,
  DoctorSettingsSet: contract.DoctorSettingsSet,
  DoctorSkip: contract.DoctorSkip,
};
export const SETTINGS_ENVELOPES = Object.fromEntries(
  Object.entries(SETTINGS_OUTPUTS).map(([name, schema]) => [`${name}Envelope`, envelope(schema)]),
);

type OperationBuilder = (
  operationId: string,
  description: string,
  response: string,
  options?: { parameters?: unknown[]; body?: string; status?: string; refusals?: string[] },
) => unknown;
type Parameter = (name: string) => unknown;

export function settingsPaths(
  operation: OperationBuilder,
  parameter: Parameter,
  query: Parameter,
  json: (name: string) => Record<string, unknown>,
) {
  const chatId = parameter('chatId'),
    cardId = parameter('cardId'),
    questionId = parameter('questionId');
  const refusals = ['403'];
  return {
    '/api/v1/settings/connection': {
      get: operation(
        'connection.read',
        'How the workspace is reached: the mode in force and the addresses',
        'Connection',
      ),
    },
    '/api/v1/settings/timezone': {
      post: operation(
        'timezone.set',
        'The workspace timezone; schedules already made keep theirs',
        'TimezoneSaved',
        { body: 'TimezoneSet', refusals },
      ),
    },
    '/api/v1/settings/view': {
      post: operation(
        'view_settings.set',
        "What the signed-in person's own screen shows (Nerd view); display only",
        'ViewSettings',
        { body: 'ViewSettingsSet', refusals },
      ),
    },
    '/api/v1/chats/{chatId}/setting-cards/{cardId}/answer': {
      post: operation(
        'setting_card.answer',
        'A timezone card a bot asked for in a conversation, answered',
        'SettingCard',
        { parameters: [chatId, cardId], body: 'SettingCardAnswer', refusals },
      ),
    },
    '/api/v1/chats/{chatId}/setting-cards/{cardId}/cancel': {
      post: operation('setting_card.cancel', 'A timezone card cancelled', 'SettingCardCancelled', {
        parameters: [chatId, cardId],
        body: 'NoBody',
        refusals,
      }),
    },
    '/api/v1/preferences/change': {
      post: operation(
        'preference.change',
        'One setting of a bot or a conversation changed, against the revision the person saw',
        'PreferenceChanged',
        { body: 'PreferenceChange', refusals },
      ),
    },
    '/api/v1/preferences/undo': {
      post: operation(
        'preference.undo',
        'The last change put back, while it is still the latest; answers for the rename, face, schedule and model changes the other operations offer',
        'PreferenceUndone',
        { body: 'PreferenceUndo', refusals },
      ),
    },
    '/api/v1/preferences/bots-model': {
      post: operation(
        'preference.bots_model',
        'One model for every bot the signed-in person owns and, for the workspace owner, for new bots, in one change; chats with their own model keep it',
        'BotsModelApplied',
        { body: 'BotsModelApply', refusals },
      ),
    },
    '/api/v1/preferences/bots-model/undo': {
      post: operation(
        'preference.bots_model.undo',
        'That change put back as one: each bot and the new-bot model return to what they were, while none has changed since',
        'PreferenceUndone',
        { body: 'BotsModelUndo', refusals },
      ),
    },
    '/api/v1/chats/{chatId}/questions/{questionId}/answer': {
      post: operation(
        'question.answer',
        'A question a bot asked in the conversation, answered, stepped back or cancelled',
        'QuestionAnswered',
        { parameters: [chatId, questionId], body: 'QuestionAnswer', refusals },
      ),
    },
    '/api/v1/chats/{chatId}/onboarding': {
      post: operation(
        'onboarding.step',
        "One step of a bot's guided setup in its direct conversation",
        'OnboardingStepped',
        { parameters: [chatId], body: 'OnboardingStep', refusals },
      ),
    },
    ...voiceSettingsOpenApiPaths({ operation, query, json, refusals }),
    '/api/v1/connectors/check': {
      post: operation(
        'connector.recheck',
        'One real read on this account connector failure row',
        'ConnectorRechecked',
        { body: 'ConnectorRecheck', refusals },
      ),
    },
    '/api/v1/connectors/check/dismiss': {
      post: operation(
        'connector.dismiss',
        "Hide this computer's failing checks for one Google account until the problem changes",
        'ConnectorDismissed',
        { body: 'ConnectorDismiss', refusals },
      ),
    },
    '/api/v1/web-search': {
      get: operation(
        'web_search.read',
        "The account's web search key and monthly cost",
        'WebSearch',
      ),
    },
    '/api/v1/web-search/key': {
      post: operation(
        'web_search.key.set',
        'The search key checked and saved for the account',
        'WebSearch',
        { body: 'WebSearchKey', refusals },
      ),
    },
    '/api/v1/web-search/key/remove': {
      post: operation('web_search.key.remove', 'The search key removed', 'WebSearch', {
        body: 'WebSearchKeyRemove',
        refusals,
      }),
    },
    '/api/v1/managed-connections': {
      get: operation(
        'managed_connections.read',
        'The signed-in account’s connected apps and accounts',
        'ManagedConnections',
      ),
      post: operation(
        'managed_connections.change',
        'Connect, check, reconnect or remove one of the signed-in account’s app connections',
        'ManagedConnectionReceipt',
        { body: 'ManagedConnectionChange', refusals },
      ),
    },
    '/api/v1/mcp-servers': {
      get: operation(
        'mcp_servers.read',
        'The signed-in account’s custom MCP server definitions and discovered tools',
        'McpServers',
      ),
      post: operation(
        'mcp_servers.change',
        'Add, toggle, refresh or remove one of the signed-in account’s custom MCP servers',
        'McpServerReceipt',
        { body: 'McpServerChange', refusals },
      ),
    },
    '/api/v1/outside-services': {
      get: operation(
        'outside_services.read',
        'Every outside service Botroom uses, what each receives, its DPA and privacy links, and the technology Botroom is built on',
        'OutsideServices',
      ),
    },
    '/api/v1/home-assistant': {
      get: operation(
        'home_assistant.read',
        "The account's Home Assistant address and whether its token still works",
        'HomeAssistant',
      ),
    },
    '/api/v1/home-assistant/connect': {
      post: operation(
        'home_assistant.connect',
        'The address and token checked against Home Assistant, then saved',
        'HomeAssistant',
        { body: 'HomeAssistantConnect', refusals },
      ),
    },
    '/api/v1/home-assistant/remove': {
      post: operation(
        'home_assistant.remove',
        'The connection and its token removed',
        'HomeAssistant',
        { body: 'NoBody', refusals },
      ),
    },
    '/api/v1/apple-health': {
      get: operation(
        'apple_health.read',
        "The signed-in account's Apple Health sync state, detected sources, and source priorities",
        'AppleHealth',
      ),
    },
    '/api/v1/apple-health/config': {
      post: operation(
        'apple_health.config',
        'Update Apple Health fitness focus, profile fields, and multi-device source priorities',
        'AppleHealth',
        { body: 'AppleHealthConfigSet', refusals },
      ),
    },
    '/api/v1/apple-health/webhook/rotate': {
      post: operation(
        'apple_health.webhook_rotate',
        'Generate or rotate a per-account push webhook token for Health Auto Export or Shortcuts',
        'AppleHealthWebhookRotated',
        { body: 'NoBody', refusals },
      ),
    },
    '/api/v1/apple-health/webhook/revoke': {
      post: operation(
        'apple_health.webhook_revoke',
        'Revoke the Apple Health webhook push token',
        'AppleHealth',
        { body: 'NoBody', refusals },
      ),
    },
    '/api/v1/apple-health/disconnect': {
      post: operation(
        'apple_health.disconnect',
        'Disconnect Apple Health and optionally delete stored health samples',
        'AppleHealth',
        { body: 'AppleHealthDisconnect', refusals },
      ),
    },
    '/api/v1/apple-health/sync-pages': {
      post: operation(
        'apple_health.sync_pages',
        'Commit atomic anchored HealthKit change pages from the Botroom iOS app',
        'AppleHealthSyncPagesResult',
        { body: 'AppleHealthSyncPagesInput', refusals },
      ),
    },
    '/api/v1/apple-health/checkpoint-rebase': {
      post: operation(
        'apple_health.checkpoint_rebase',
        'Rebase a per-device HealthKit anchored query cursor',
        'AppleHealthRebaseResult',
        { body: 'AppleHealthRebaseInput', refusals },
      ),
    },
    '/api/v1/whatsapp': {
      get: operation(
        'whatsapp.read',
        "The signed-in account's linked WhatsApp bot connection status and pairing details",
        'WhatsApp',
      ),
    },
    '/api/v1/whatsapp/pair': {
      post: operation(
        'whatsapp.pair',
        'Start linking a dedicated WhatsApp account by QR code or pairing code',
        'WhatsApp',
        { body: 'WhatsAppPairInput', refusals },
      ),
    },
    '/api/v1/whatsapp/recipient': {
      post: operation(
        'whatsapp.recipient',
        'Update the personal WhatsApp phone number bots are allowed to message',
        'WhatsApp',
        { body: 'WhatsAppRecipientInput', refusals },
      ),
    },
    '/api/v1/whatsapp/test': {
      post: operation(
        'whatsapp.test',
        'Send a test WhatsApp message to the account owner’s configured phone number',
        'WhatsAppTestResult',
        { body: 'NoBody', refusals },
      ),
    },
    '/api/v1/whatsapp/disconnect': {
      post: operation(
        'whatsapp.disconnect',
        'Disconnect the linked WhatsApp account and clear saved session credentials',
        'WhatsApp',
        { body: 'WhatsAppDisconnectInput', refusals },
      ),
    },
    '/api/v1/doctor': {
      get: operation(
        'doctor.read',
        "The conversation doctor's settings and cases, newest first, for the workspace owner",
        'Doctor',
        { parameters: [query('status'), query('cursor')] },
      ),
    },
    '/api/v1/doctor/case': {
      get: operation('doctor.case', 'One case and its timeline', 'DoctorCase', {
        parameters: [query('id')],
      }),
    },
    '/api/v1/doctor/run': {
      post: operation(
        'doctor.run',
        'One checkup sweep out of schedule, for the workspace owner',
        'DoctorRan',
        { body: 'NoBody', refusals },
      ),
    },
    '/api/v1/doctor/settings': {
      post: operation(
        'doctor.settings',
        "The doctor's switch, or the time of its nightly checkup",
        'DoctorSettingsSaved',
        { body: 'DoctorSettingsSet', refusals },
      ),
    },
    '/api/v1/chats/{chatId}/doctor/skip': {
      post: operation('doctor.skip', 'A waiting retry declined', 'DoctorSkipped', {
        parameters: [chatId],
        body: 'DoctorSkip',
        refusals,
      }),
    },
    '/api/v1/media/image': {
      get: {
        operationId: 'media_image.read',
        parameters: [query('u'), query('s'), query('dl')],
        responses: {
          '200': {
            description:
              "A reply's picture, fetched by the server; only an address the server signed into a transcript loads",
            content: { 'image/*': { schema: { type: 'string', format: 'binary' } } },
          },
        },
      },
    },
    '/api/v1/media/favicon': {
      get: {
        operationId: 'media_favicon.read',
        parameters: [query('h'), query('s')],
        responses: {
          '200': {
            description:
              "A linked site's favicon, fetched by the server; only a host the server signed into a transcript loads",
            content: { 'image/*': { schema: { type: 'string', format: 'binary' } } },
          },
        },
      },
    },
    '/api/v1/chats/{chatId}/html-card': {
      get: {
        operationId: 'html_card.read',
        parameters: [chatId, query('call'), query('theme'), query('accent')],
        responses: {
          '200': {
            description: "A bot's HTML card as its own sandboxed document, for a frame",
            content: { 'text/html': { schema: { type: 'string' } } },
          },
        },
      },
    },
  };
}
