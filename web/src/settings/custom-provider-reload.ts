import { useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/workspace-context';
import { customProvidersKey } from './custom-providers-data';
import type { useAction } from '@/forms';

export type Action = ReturnType<typeof useAction>;

export type Reload = () => Promise<void>;

export type Preset = 'ollama' | 'compatible';

export const OLLAMA_KEY = 'ollama';

export const FILTER_HELP =
  'Model ids, or a prefix ending in /*, separated by commas. Only matching models are listed, and a call to any other model is refused. Leave it empty to allow every model.';

export function useCustomReload(): Reload {
  const { refresh } = useWorkspace();
  const client = useQueryClient();
  return async () => {
    await client.invalidateQueries({ queryKey: customProvidersKey });
    await refresh();
  };
}
