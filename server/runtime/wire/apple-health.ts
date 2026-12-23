import type { Privacy } from '../../access/index.ts';
import {
  AppleHealth,
  WhatsAppService,
  createPrivateConnectionCheck,
} from '../../connectors/index.ts';
import type { WhatsAppOptions } from '../../connectors/index.ts';
import type { Policy } from '../../policy/index.ts';
import type { Store } from '../../store/index.ts';
import { HomeAssistant } from '../../tools/index.ts';
import type { ProviderKeys } from '../../vault/index.ts';

export function wirePersonalConnectors(
  options: {
    store: Store;
    privacy: Privacy;
    policy: Policy;
    providerKeys: ProviderKeys;
    keySecret?: unknown;
    homeAssistantOptions: Record<string, unknown>;
    whatsappOptions?: Partial<WhatsAppOptions>;
    clock: () => number;
  },
  onWhatsAppChange?: (account: string) => void,
) {
  const {
    store,
    privacy,
    policy,
    providerKeys,
    keySecret,
    homeAssistantOptions,
    whatsappOptions = {},
    clock,
  } = options;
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
  const whatsapp = new WhatsAppService({
    db: store.db,
    secret: keySecret,
    now: clock,
    onChange: onWhatsAppChange,
    onLog: (message) => store.log(null, 'whatsapp', message),
    rehearsal: process.env.BOTROOM_REHEARSAL === '1',
    autoConnect: process.env.BOTROOM_REHEARSAL !== '1',
    ...whatsappOptions,
  });
  whatsapp.init();
  const { assertPrivateConnection } = createPrivateConnectionCheck({ store, privacy, policy });
  return { homeAssistant, appleHealth, whatsapp, assertPrivateConnection };
}
