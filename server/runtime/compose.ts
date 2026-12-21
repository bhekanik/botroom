import { wireStores } from './wire/stores.ts';
import { wireComputers } from './wire/computers.ts';
import { wireProviders } from './wire/providers.ts';
import { wireUtilityModels } from './wire/utility-models.ts';
import { wireConversation } from './wire/conversation.ts';
import { wireAdmission } from './wire/admission.ts';
import { wireTools } from './wire/tools.ts';
import { wireHarness } from './wire/harness.ts';
import { wireBackground } from './wire/background.ts';
import { wireNotifications } from './wire/notifications.ts';
import { wireBotSettings } from './wire/bot-settings.ts';
import { wireSweeps } from './wire/sweeps.ts';
import { wireSurface } from './wire/surface.ts';
import { PARALLEL_TOOLS, MAX_PARALLEL_TEAMMATES } from '../work/index.ts';
import type { Late } from './wire/late.ts';
import type { RuntimeOptions } from './wire/options.ts';

export type { RuntimeOptions };
export type Runtime = Awaited<ReturnType<typeof createRuntime>>;

export { PARALLEL_TOOLS, MAX_PARALLEL_TEAMMATES };

export async function createRuntime(
  directory: string,
  {
    people: suppliedPeople,
    models: suppliedModels,
    modelChoices,
    subscriptionAccount: suppliedSubscriptionAccount,
    subscriptionFetch,
    recapGenerate,
    recapTimeoutMs,
    clearSettleMs = 15_000,
    dreamGenerate,
    dreamTimeoutMs,
    localTools: suppliedLocalTools,
    cloudConfig,
    cloudProvider,
    beforeAdmission,
    connectionConfig,
    keySecret,
    openrouter: openrouterOptions = {},
    voice: voiceOptions = {},
    push: pushOptions = {},
    customProviders: customProviderOptions = {},
    doctor: doctorOptions = {},
    everyday: everydayOptions = {},
    webSearch: webSearchOptions = {},
    jobSearch: jobSearchOptions = {},
    homeAssistant: homeAssistantOptions = {},
    whatsapp: whatsappOptions = {},
    appConnections: appConnectionOptions = {},
    media: mediaOptions = {},
    pages: pagesOptions = {},
    watches: watchOptions = {},
    webRead: webReadOptions = {},
    compaction: compactionOptions = null,
    acknowledgements: acknowledgementOptions = {},
    understanding: understandingOptions = {},
    understandingTimeoutMs,
    prepareRequests = false,
    generationRetries = 1,
    toolsOnDemand = false,
    clock = Date.now,
  }: RuntimeOptions = {},
) {
  const supplied = {
    directory,
    suppliedPeople,
    suppliedModels,
    modelChoices,
    suppliedSubscriptionAccount,
    subscriptionFetch,
    recapGenerate,
    recapTimeoutMs,
    clearSettleMs,
    dreamGenerate,
    dreamTimeoutMs,
    suppliedLocalTools,
    cloudConfig,
    cloudProvider,
    beforeAdmission,
    connectionConfig,
    keySecret,
    openrouterOptions,
    voiceOptions,
    pushOptions,
    customProviderOptions,
    doctorOptions,
    everydayOptions,
    webSearchOptions,
    jobSearchOptions,
    homeAssistantOptions,
    whatsappOptions,
    appConnectionOptions,
    mediaOptions,
    pagesOptions,
    watchOptions,
    webReadOptions,
    compactionOptions,
    acknowledgementOptions,
    understandingOptions,
    understandingTimeoutMs,
    prepareRequests,
    generationRetries,
    toolsOnDemand,
    clock,
  };
  const late = {} as Late;
  const storesStage = await wireStores(supplied, late);
  const computersStage = wireComputers({ ...supplied, ...storesStage }, late);
  const providersStage = await wireProviders(
    { ...supplied, ...storesStage, ...computersStage },
    late,
  );
  const utilityModelsStage = wireUtilityModels(
    { ...supplied, ...storesStage, ...providersStage },
    late,
  );
  const conversationStage = wireConversation(
    { ...supplied, ...storesStage, ...computersStage, ...providersStage, ...utilityModelsStage },
    late,
  );
  const admissionStage = wireAdmission(
    {
      ...supplied,
      ...storesStage,
      ...computersStage,
      ...providersStage,
      ...utilityModelsStage,
      ...conversationStage,
    },
    late,
  );
  const toolsStage = wireTools(
    {
      ...supplied,
      ...storesStage,
      ...computersStage,
      ...providersStage,
      ...utilityModelsStage,
      ...conversationStage,
      ...admissionStage,
    },
    late,
  );
  const harnessStage = await wireHarness(
    {
      ...supplied,
      ...storesStage,
      ...computersStage,
      ...providersStage,
      ...utilityModelsStage,
      ...conversationStage,
      ...admissionStage,
    },
    late,
  );
  const backgroundStage = await wireBackground(
    {
      ...supplied,
      ...storesStage,
      ...computersStage,
      ...providersStage,
      ...utilityModelsStage,
      ...conversationStage,
      ...admissionStage,
      ...toolsStage,
      ...harnessStage,
    },
    late,
  );
  const notificationsStage = wireNotifications(
    {
      ...supplied,
      ...storesStage,
      ...computersStage,
      ...providersStage,
      ...utilityModelsStage,
      ...conversationStage,
      ...admissionStage,
      ...backgroundStage,
    },
    late,
  );
  wireBotSettings(
    {
      ...storesStage,
      ...providersStage,
      ...conversationStage,
      ...notificationsStage,
    },
    late,
  );
  const sweepsStage = wireSweeps(
    {
      ...storesStage,
      ...providersStage,
      ...conversationStage,
      ...admissionStage,
      ...backgroundStage,
    },
    late,
  );
  return wireSurface(
    {
      ...supplied,
      ...storesStage,
      ...computersStage,
      ...providersStage,
      ...utilityModelsStage,
      ...conversationStage,
      ...admissionStage,
      ...harnessStage,
      ...backgroundStage,
      ...notificationsStage,
      ...sweepsStage,
    },
    late,
  );
}
