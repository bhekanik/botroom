import type { Tone } from '@/forms';
import type { Vault } from './secrets-data';

export const FIRECRAWL_HOST = 'api.firecrawl.dev';
export const FIRECRAWL_KEYS_URL = 'https://www.firecrawl.dev/app/api-keys';

export function firecrawlStatus(
  secret: Vault['secrets'][number] | undefined,
  household: boolean,
): { tone: Tone; help: string } {
  if (secret)
    return secret.readable
      ? { tone: 'online', help: 'Saved. Your bots use it to search jobs and people.' }
      : { tone: 'attention', help: 'The saved key can’t be read. Replace it.' };
  if (household)
    return {
      tone: 'online',
      help: 'Searching on the household’s shared key until you add your own.',
    };
  return {
    tone: 'off',
    help: 'Not set up. A bot also asks for the key in the chat the first time it searches.',
  };
}
