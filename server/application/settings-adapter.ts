import { createSettingsApplication } from './settings.ts';
import type { SettingsDependencies, SpokenAnswer } from './settings.ts';
import { createGuards, denied, notFound } from './application-guards.ts';
import type { GuardPrivacy, GuardRuntime } from './application-guards.ts';
import { WORKSPACE_OWNER } from '../access/index.ts';
import { CARD_CSP, CARD_CSP_SCRIPTLESS, cardDocument, findCard } from '../conversation/index.ts';
import { IMAGE_TYPES } from '../tools/index.ts';
import { outsideServicesView } from '../policy/index.ts';
import type { ServicesRuntime } from '../policy/index.ts';
import type {
  AppConnections,
  AppleHealth,
  ConnectorChecks,
  McpServerManager,
  WhatsAppService,
} from '../connectors/index.ts';
import type { Interactions, SettingCards } from '../conversation/index.ts';
import type { Doctor } from '../doctor/index.ts';
import { BOTS_MODEL } from '../identity/index.ts';
import type { Preferences, ViewSettings } from '../identity/index.ts';
import type { OpenRouter } from '../models/index.ts';
import type { EventBus } from '../notifications/index.ts';
import type { Store } from '../store/index.ts';
import type { HomeAssistant, WebSearch, createMediaProxy } from '../tools/index.ts';
import type { Automation } from '../work/index.ts';
import type { Voice } from '../voice/index.ts';

const BOT_PREFERENCES = new Set(['responsibility', 'model', 'face', 'name', 'heartbeat']);
type Features = {
  connectorChecks?: ConnectorChecks | null;
  voice?: Voice | null;
  webSearch?: WebSearch | null;
  appConnections?: AppConnections | null;
  mcpServers?: McpServerManager | null;
  homeAssistant?: HomeAssistant | null;
  appleHealth?: AppleHealth | null;
  whatsapp?: WhatsAppService | null;
  media?: ReturnType<typeof createMediaProxy> | null;
  doctor?: (Doctor & { nightly: NonNullable<Doctor['nightly']> }) | null;
};
type SettingsRuntime = GuardRuntime &
  Features &
  ServicesRuntime & {
    store: Pick<Store, 'chat' | 'setTimezone' | 'db'>;
    openrouter?: Pick<OpenRouter, 'catalog'> | null;
    connections: { inspect(): object };
    viewSettings: Pick<ViewSettings, 'set'>;
    events?: Pick<EventBus, 'publish'> | null;
    settingCards: Pick<SettingCards, 'answer' | 'applied' | 'cancel'>;
    preferences: Pick<Preferences, 'change' | 'undo' | 'applyBots' | 'undoBots'>;
    automation?: Pick<Automation, 'locate' | 'requester'> | null;
    interactions: Pick<Interactions, 'question' | 'updateQuestion' | 'updateSetup'>;
    taskThreadsOf?: ((chatId: string) => string[]) | null;
    transcript: (chatId: string) => Promise<{ entries: TranscriptEntries }>;
  };
type TranscriptEntries = Parameters<typeof findCard>[0];
type ReplyTrust = { marked(entry: unknown): boolean };
type SettingsPrivacy = GuardPrivacy;

const refused = (status: number, message: string) => Object.assign(new Error(message), { status });

export function createSettingsApplications({
  runtime,
  privacy,
  assertPrincipal,
  trustOf,
}: {
  runtime: SettingsRuntime;
  privacy: SettingsPrivacy;
  assertPrincipal: SettingsDependencies['assertPrincipal'];
  trustOf: (entries: TranscriptEntries) => ReplyTrust;
}) {
  const guards = createGuards({ runtime, privacy });
  const { lineage } = guards;
  const feature = <Name extends keyof Features>(name: Name): NonNullable<Features[Name]> => {
    const part = runtime[name];
    if (!part) throw refused(404, 'Operation not found.');
    return part;
  };
  const loadOpenrouter = (account: string) =>
    runtime.openrouter ? runtime.openrouter.catalog(account).catch(() => null) : Promise.resolve();
  const speechScope = (chatId: string | null) =>
    chatId ? { chatId, botId: runtime.store.chat(chatId).botId } : {};

  return createSettingsApplication({
    recheckConnector: (principal, input) =>
      feature('connectorChecks').recheck(principal.account, input),
    dismissConnector: (principal, input) =>
      feature('connectorChecks').dismiss(principal.account, input),
    assertPrincipal,
    seeChat: (principal, chatId) => {
      guards.chatOf(principal, chatId);
    },
    sendIn: guards.sendIn,
    botOfChat: guards.botOfChat,
    isWorkspaceOwner: (principal) => principal.account === WORKSPACE_OWNER && !!runtime.doctor,
    effect: (action, resource, { chatId }) =>
      guards.effect(action, resource, chatId ? lineage(runtime.store.chat(chatId)) : ['owner']),
    connection: (principal) => ({ ...runtime.connections.inspect(), context: principal.context }),
    setTimezone: ({ timezone }) => runtime.store.setTimezone(timezone),
    setView: (principal, change) => {
      const saved = runtime.viewSettings.set(principal.account, change);
      runtime.events?.publish(
        'settings.changed',
        { key: 'view' },
        { audience: [principal.account] },
      );
      return saved;
    },
    answerSettingCard: (chatId, cardId, change) =>
      'applied' in change
        ? runtime.settingCards.applied({ id: cardId, chatId })
        : runtime.settingCards.answer({ id: cardId, chatId, timezone: change.timezone }),
    cancelSettingCard: (chatId, cardId) => runtime.settingCards.cancel({ id: cardId, chatId }),
    changePreference: async (principal, input) => {
      if (input.chatId !== undefined) guards.chatOf(principal, input.chatId);
      guards.seeBot(principal, input.botId);
      if (BOT_PREFERENCES.has(input.setting)) guards.ownBot(principal, input.botId);
      if ((input.value as { provider?: unknown } | null)?.provider === 'openrouter')
        await loadOpenrouter(principal.account);
      return runtime.preferences.change(input, 'human', { account: principal.account });
    },
    undoPreference: async (principal, input) => {
      if (input.chatId !== undefined) guards.chatOf(principal, input.chatId);
      guards.seeBot(principal, input.botId);
      const setting =
        (
          runtime.store.db
            .prepare('SELECT setting FROM preference_audit WHERE id=?')
            .get(input.id) as { setting: string } | undefined
        )?.setting ?? '';
      const [kind, ref] = setting.split(/:(.*)/s) as [string, string?];
      if (BOT_PREFERENCES.has(kind)) {
        guards.ownBot(principal, input.botId);
        if (kind === 'responsibility' && ref) guards.ownBot(principal, ref);
      }
      if (kind === BOTS_MODEL && ref !== principal.account)
        throw denied('Only the person who made this change can undo it.');
      if (
        (kind === 'name' && ref && !privacy.ownsBot(principal.account, ref)) ||
        (kind === 'schedule_prompt' && !privacy.ownsBot(principal.account, input.botId))
      )
        throw denied('Only this bot’s owner can undo its rename.');
      if (kind === 'schedule') {
        const found = runtime.automation?.locate(ref);
        if (found) {
          if (!privacy.canSeeChat(principal.account, found.chatId)) throw notFound('Schedule');
          guards.mayWorkIn(principal, found.chatId);
          if (runtime.automation!.requester(found.id) !== principal.account)
            throw denied('Only the person who set up this schedule can change it.');
        }
      }
      await loadOpenrouter(principal.account);
      return runtime.preferences.undo(input, { account: principal.account });
    },
    applyBotsModel: async (principal, { provider, model }) => {
      if (provider === 'openrouter') await loadOpenrouter(principal.account);
      return runtime.preferences.applyBots({ model: { provider, model } }, 'human', {
        account: principal.account,
        newBots: principal.account === WORKSPACE_OWNER,
      });
    },
    undoBotsModel: async (principal, input) => {
      await loadOpenrouter(principal.account);
      return runtime.preferences.undoBots(input, principal.account);
    },
    answerQuestion: (chatId, questionId, change) => {
      const question = runtime.interactions.question(questionId);
      const taskChatId =
        question && runtime.taskThreadsOf?.(chatId).includes(question.chatId)
          ? question.chatId
          : chatId;
      return runtime.interactions.updateQuestion({ id: questionId, chatId: taskChatId, ...change });
    },
    stepOnboarding: (principal, chatId, change) => {
      guards.ownBot(principal, change.botId);
      return runtime.interactions.updateSetup({ chatId, ...change });
    },
    voice: async (principal) => {
      const voice = feature('voice');
      await voice.probe(principal.account, { waitMs: 1500 });
      return voice.view(principal.account);
    },
    configureVoice: (principal, change) => feature('voice').configure(principal.account, change),
    setVoiceKey: (principal, { provider, key }) =>
      feature('voice').addKey(principal.account, provider, key),
    removeVoiceKey: (principal, provider) =>
      feature('voice').removeKey(principal.account, provider),
    saveVoiceProvider: (principal, { provider, config, token }) =>
      feature('voice').saveProvider(principal.account, provider, config, token),
    removeVoiceProvider: (principal, provider) =>
      feature('voice').removeProvider(principal.account, provider),
    transcribe: (principal, { bytes, type, provider, chatId, signal }) =>
      feature('voice').transcribe(principal.account, {
        bytes,
        type,
        provider,
        signal,
        ...speechScope(chatId),
      }),
    speak: async (principal, { text, provider, voice, chatId, signal }) => {
      const out = (await feature('voice').speak(principal.account, {
        text,
        provider,
        voice,
        signal,
        ...speechScope(chatId),
      })) as SpokenAnswer;
      return out.browser
        ? { browser: true, reason: out.reason }
        : { type: out.type, bytes: out.bytes, provider: out.provider };
    },
    prepareVoice: (principal, { text, mode, chatId, signal }) =>
      feature('voice').prepareNarration(principal.account, {
        text,
        mode,
        signal,
        ...speechScope(chatId),
      }),
    webSearch: (principal) => feature('webSearch').view(principal.account),
    setSearchKey: async (principal, change) => {
      const search = feature('webSearch');
      if ('key' in change) return search.addKey(principal.account, change.provider, change.key);
      search.setTregEnabled(principal.account, change.enabled);
      return search.view(principal.account);
    },
    removeSearchKey: (principal, provider) =>
      feature('webSearch').removeKey(principal.account, provider),
    managedConnections: (principal) => feature('appConnections').view(principal.account),
    changeManagedConnection: (principal, input) =>
      feature('appConnections').change(principal.account, input),
    mcpServers: (principal) => feature('mcpServers').view(principal.account),
    changeMcpServer: (principal, input) => feature('mcpServers').change(principal.account, input),
    outsideServices: (principal) =>
      outsideServicesView(runtime, principal.account, {
        isOwner: principal.account === WORKSPACE_OWNER,
      }),
    homeAssistant: (principal) => feature('homeAssistant').view(principal.account),
    connectHomeAssistant: (principal, { url, token }) =>
      feature('homeAssistant').connect(principal.account, { url, token }),
    removeHomeAssistant: (principal) => feature('homeAssistant').remove(principal.account),
    appleHealth: (principal) => feature('appleHealth').view(principal.account),
    configureAppleHealth: (principal, input) =>
      feature('appleHealth').configure(principal.account, input),
    rotateAppleHealthWebhook: (principal) =>
      feature('appleHealth').rotateWebhookToken(principal.account),
    revokeAppleHealthWebhook: (principal) =>
      feature('appleHealth').revokeWebhookToken(principal.account),
    disconnectAppleHealth: (principal, input) =>
      feature('appleHealth').disconnect(principal.account, Boolean(input.deleteData)),
    syncAppleHealthPages: (principal, input) =>
      feature('appleHealth').ingestChangePages(principal.account, input),
    rebaseAppleHealthCheckpoint: (principal, input) =>
      feature('appleHealth').rebaseCheckpoint(principal.account, input),
    whatsapp: (principal) => feature('whatsapp').view(principal.account),
    pairWhatsApp: (principal, input) => feature('whatsapp').startPairing(principal.account, input),
    setWhatsAppRecipient: (principal, input) => {
      if (input.defaultBotId) guards.seeBot(principal, input.defaultBotId);
      return feature('whatsapp').updateOwnerPhone(principal.account, input);
    },
    testWhatsApp: (principal) => feature('whatsapp').sendTest(principal.account),
    disconnectWhatsApp: (principal, input) =>
      feature('whatsapp').disconnect(principal.account, input),
    doctor: (principal, { status, cursor }) =>
      feature('doctor').overview(principal.account, { status, cursor }),
    doctorCase: (principal, id) => feature('doctor').detail(principal.account, id),
    runDoctor: async (principal) => {
      const doctor = feature('doctor');
      const result = await doctor.nightly.sweep();
      await doctor.tick();
      return { ...doctor.overview(principal.account, {}), ranNow: result };
    },
    setDoctor: (principal, change) => {
      const doctor = feature('doctor');
      return 'nightlyTime' in change
        ? doctor.nightly.setTime(principal.account, change.nightlyTime, {
            expectedRevision: change.expectedRevision,
          })
        : doctor.set(principal.account, change.enabled, {
            expectedRevision: change.expectedRevision,
          });
    },
    skipDoctorRetry: (principal, chatId, actionId) =>
      feature('doctor').skip(principal.account, chatId, actionId),
    mediaImage: async ({ u, s }) => {
      const image = await feature('media').image(u, s);
      return {
        type: image.type,
        bytes: image.bytes,
        name: `image.${IMAGE_TYPES[image.type as keyof typeof IMAGE_TYPES]}`,
      };
    },
    mediaFavicon: async ({ h, s }) => {
      const icon = await feature('media').favicon(h, s);
      return { type: icon.type, bytes: icon.bytes, name: 'favicon' };
    },
    htmlCard: async (_principal, chatId, { call, theme, accent }) => {
      const entries = (await runtime.transcript(chatId)).entries;
      const card = findCard(entries, call);
      if (!card) return null;
      const scripts = !trustOf(entries).marked(card.entry);
      return {
        document: Buffer.from(
          cardDocument(card.html, {
            theme: theme === 'light' ? 'light' : 'dark',
            accent: accent ?? null,
            scripts,
          }),
        ),
        csp: scripts ? CARD_CSP : CARD_CSP_SCRIPTLESS,
      };
    },
  });
}
