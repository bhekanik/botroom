import { createBotSettings, draftSetting } from '../../application/index.ts';
import type { BotSettings, SettingDraftDeps } from '../../application/index.ts';
import type { Late } from './late.ts';
import type { StoresStage } from './stores.ts';
import type { ProvidersStage } from './providers.ts';
import type { ConversationStage } from './conversation.ts';
import type { NotificationsStage } from './notifications.ts';

type Before = Pick<
  StoresStage,
  | 'store'
  | 'viewSettings'
  | 'aboutYou'
  | 'pages'
  | 'preferences'
  | 'privacy'
  | 'policy'
  | 'execution'
> &
  Pick<ProvidersStage, 'voice' | 'modelFallback' | 'vault'> &
  Pick<ConversationStage, 'modelSettings' | 'events'> &
  Pick<NotificationsStage, 'botNotifications'>;

export type BotSettingsStage = {
  botSettings: BotSettings;
  draftSetting: (
    setting: unknown,
    value: unknown,
    requester: { account: string },
  ) => ReturnType<typeof draftSetting>;
};

export function wireBotSettings(before: Before, late: Late): BotSettingsStage {
  const { store, preferences, privacy, events } = before;
  const botSettings = createBotSettings({
    store,
    viewSettings: before.viewSettings,
    voice: before.voice ?? null,
    aboutYou: before.aboutYou,
    pages: before.pages,
    modelSettings: before.modelSettings as never,
    backgroundModels: late.backgroundModels as never,
    modelFallback: before.modelFallback as never,
    doctor: late.doctor ?? null,
    doctorNightly: late.doctorNightly ?? null,
    botNotifications: before.botNotifications,
    publish: (key, account) =>
      events.publish('settings.changed', { key }, account ? { audience: [account] } : {}),
  });
  preferences.settings = botSettings;
  const ownBots = (account: string) =>
    store.bots().filter((bot) => privacy.ownsBot(account, bot.id));
  const drafts: SettingDraftDeps = {
    workers: () => before.execution.workers(),
    rules: () => before.policy.rules(),
    secret: (account, name) => before.vault?.get(account, name) ?? null,
    ownBots,
  };
  late.botSettings = botSettings;
  late.draftSetting = (setting, value, requester) =>
    draftSetting(drafts, setting, value, requester);
  return { botSettings, draftSetting: late.draftSetting };
}
