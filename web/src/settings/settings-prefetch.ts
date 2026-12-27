import { quietHoursQuery } from './quiet-hours-query';
import { userSkillsQuery } from '@/data';
import { outsideServicesQuery } from './outside-services-data';
import type { QueryClient } from '@tanstack/react-query';
import { accountsQuery } from '@/app-connections';
import { pageExpiryQuery } from '@/bot-pages';
import type { SectionId } from '@/routes';
import { voiceQuery } from '@/voice';
import { webSearchQuery } from '@/web-search';
import { appleHealthQuery } from './apple-health/apple-health-api';
import { homeAssistantQuery } from './home-assistant/home-assistant-api';
import { whatsappQuery } from './whatsapp/whatsapp-api';
import {
  aboutYouQuery,
  connectionQuery,
  customProvidersQuery,
  devicesQuery,
  openRouterQuery,
  passkeysQuery,
  peopleQuery,
  phoneSettingsQuery,
  subscriptionQuery,
  trustComputersQuery,
  trustQuery,
  usageCurrentQuery,
  vaultQuery,
} from './settings-queries';

const quiet = (work: Promise<unknown>) => {
  void work.catch(() => {});
};

const hasAccount = (client: QueryClient) =>
  Boolean(client.getQueryData<{ user?: unknown }>(['access'])?.user);

export function prefetchSettingsSection(
  client: QueryClient,
  section: SectionId | null,
  context?: string,
) {
  switch (section) {
    case 'account':
      if (!hasAccount(client)) return;
      quiet(client.prefetchQuery(passkeysQuery));
      quiet(client.prefetchQuery(connectionQuery));
      quiet(client.prefetchQuery(devicesQuery));
      quiet(client.prefetchQuery(subscriptionQuery));
      quiet(client.prefetchQuery(openRouterQuery));
      quiet(client.prefetchQuery(customProvidersQuery));
      quiet(client.prefetchQuery(webSearchQuery));
      quiet(client.prefetchQuery(voiceQuery));
      return;
    case 'general':
      if (context) quiet(client.prefetchQuery(quietHoursQuery(context)));
      return;
    case 'people':
      if (context) quiet(client.prefetchQuery(peopleQuery(context)));
      return;
    case 'phone':
      if (context) quiet(client.prefetchQuery(phoneSettingsQuery(context)));
      return;
    case 'skills':
      quiet(client.prefetchQuery(userSkillsQuery));
      return;
    case 'advanced':
      quiet(client.prefetchQuery(trustQuery));
      return;
    case 'services':
      quiet(client.prefetchQuery(outsideServicesQuery));
      return;
    case 'about':
      quiet(client.prefetchQuery(aboutYouQuery));
      return;
    case 'models':
      quiet(client.prefetchQuery(subscriptionQuery));
      quiet(client.prefetchQuery(openRouterQuery));
      quiet(client.prefetchQuery(customProvidersQuery));
      return;
    case 'tools':
      quiet(client.prefetchQuery(accountsQuery));
      quiet(client.prefetchQuery(webSearchQuery));
      quiet(client.prefetchQuery(homeAssistantQuery));
      quiet(client.prefetchQuery(appleHealthQuery));
      quiet(client.prefetchQuery(whatsappQuery));
      quiet(client.prefetchQuery(vaultQuery));
      quiet(client.prefetchQuery(pageExpiryQuery));
      quiet(client.prefetchQuery(voiceQuery));
      return;
    case 'app-connections':
      quiet(client.prefetchQuery(accountsQuery));
      return;
    case 'web-search':
      quiet(client.prefetchQuery(webSearchQuery));
      return;
    case 'home-assistant':
      quiet(client.prefetchQuery(homeAssistantQuery));
      return;
    case 'apple-health':
      quiet(client.prefetchQuery(appleHealthQuery));
      return;
    case 'whatsapp':
      quiet(client.prefetchQuery(whatsappQuery));
      return;
    case 'voice':
      quiet(client.prefetchQuery(voiceQuery));
      return;
    case 'secrets':
    case 'job-search':
      quiet(client.prefetchQuery(vaultQuery));
      return;
    case 'safety':
      quiet(client.prefetchQuery(vaultQuery));
      quiet(client.prefetchQuery(trustQuery));
      quiet(client.prefetchQuery(trustComputersQuery));
      return;
    case 'usage':
      quiet(client.prefetchQuery(usageCurrentQuery));
      return;
    default:
      return;
  }
}

export function prefetchAllSettings(client: QueryClient) {
  if (hasAccount(client)) {
    quiet(client.prefetchQuery(passkeysQuery));
    quiet(client.prefetchQuery(connectionQuery));
    quiet(client.prefetchQuery(devicesQuery));
  }
  quiet(client.prefetchQuery(subscriptionQuery));
  quiet(client.prefetchQuery(openRouterQuery));
  quiet(client.prefetchQuery(customProvidersQuery));
  quiet(client.prefetchQuery(aboutYouQuery));
  quiet(client.prefetchQuery(accountsQuery));
  quiet(client.prefetchQuery(webSearchQuery));
  quiet(client.prefetchQuery(homeAssistantQuery));
  quiet(client.prefetchQuery(appleHealthQuery));
  quiet(client.prefetchQuery(whatsappQuery));
  quiet(client.prefetchQuery(vaultQuery));
  quiet(client.prefetchQuery(pageExpiryQuery));
  quiet(client.prefetchQuery(voiceQuery));
  quiet(client.prefetchQuery(trustQuery));
  quiet(client.prefetchQuery(trustComputersQuery));
  quiet(client.prefetchQuery(usageCurrentQuery));
}
