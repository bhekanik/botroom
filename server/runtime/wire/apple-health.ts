import type { Privacy } from '../../access/index.ts';
import { AppleHealth, createPrivateConnectionCheck } from '../../connectors/index.ts';
import type { Policy } from '../../policy/index.ts';
import type { Store } from '../../store/index.ts';
import { HomeAssistant } from '../../tools/index.ts';
import type { ProviderKeys } from '../../vault/index.ts';

export function wirePersonalConnectors(options: {
  store: Store;
  privacy: Privacy;
  policy: Policy;
  providerKeys: ProviderKeys;
  homeAssistantOptions: Record<string, unknown>;
  clock: () => number;
}) {
  const { store, privacy, policy, providerKeys, homeAssistantOptions, clock } = options;
  const homeAssistant = new HomeAssistant({
    db: store.db,
    keys: providerKeys,
    ...homeAssistantOptions,
  });
  const appleHealth = new AppleHealth({
    db: store.db,
    timezone: () => store.settings().timezone ?? 'UTC',
    webhookOrigin: () =>
      process.env.BOTROOM_WEBHOOK_ORIGIN || process.env.BOTROOM_PUBLIC_ORIGIN || null,
    now: clock,
  });
  const { assertPrivateConnection } = createPrivateConnectionCheck({ store, privacy, policy });
  return { homeAssistant, appleHealth, assertPrivateConnection };
}
