import type { readCustomProviders, readOpenRouter, readSubscription } from '@/data';
import type { VoiceSettings } from '@/voice';
import type { WebSearchSettings } from '@/web-search';
import type { jobSearchTool } from './tool-status';

export type Shared = { service: string; label: string; help: string; shared: boolean };

type Read<F extends (...args: never[]) => Promise<unknown>> = Awaited<ReturnType<F>> | undefined;

export function modelKeys(
  subscription: Read<typeof readSubscription>,
  router: Read<typeof readOpenRouter>,
  custom: Read<typeof readCustomProviders>,
): Shared[] {
  const rows: Shared[] = [];
  if (subscription?.connected && subscription.householdCanUse !== undefined)
    rows.push({
      service: 'chatgpt',
      label: 'ChatGPT sign-in',
      help: 'Models on your ChatGPT plan.',
      shared: subscription.householdCanUse,
    });
  if (router?.connected && router.householdCanUse !== undefined)
    rows.push({
      service: 'openrouter',
      label: 'OpenRouter key',
      help: 'Pay-per-use models. Their use counts against your OpenRouter limit.',
      shared: router.householdCanUse,
    });
  for (const provider of custom?.providers ?? []) {
    if (provider.mine && provider.householdCanUse !== undefined)
      rows.push({
        service: provider.id,
        label: provider.name,
        help: 'Your OpenAI-compatible provider.',
        shared: provider.householdCanUse,
      });
  }
  return rows;
}

export function toolKeys(
  search: WebSearchSettings | undefined,
  voice: VoiceSettings | undefined,
  firecrawl: ReturnType<typeof jobSearchTool>,
): Shared[] {
  const rows: Shared[] = [];
  if (search?.connected && search.householdCanUse !== undefined)
    rows.push({
      service: search.provider,
      label: `${search.label} key`,
      help: 'Web search for bots.',
      shared: search.householdCanUse,
    });
  rows.push(...voiceKeys(voice));
  if (firecrawl?.householdCanUse !== undefined)
    rows.push({
      service: 'firecrawl',
      label: 'Firecrawl key',
      help: 'Job search.',
      shared: firecrawl.householdCanUse,
    });
  return rows;
}

function voiceKeys(voice: VoiceSettings | undefined): Shared[] {
  const labels = new Map(
    voice?.providers
      .toReversed()
      .map((provider) => [provider.credential, provider.credentialLabel]),
  );
  return Object.entries(voice?.keys ?? {}).flatMap(([credential, key]) =>
    !key.connected || key.householdCanUse === undefined
      ? []
      : [
          {
            service: credential,
            label: labels.get(credential) ?? credential,
            help: 'Read aloud and dictation.',
            shared: key.householdCanUse,
          },
        ],
  );
}
