import { useState } from 'react';
import type { CustomProviderInput } from '../../../contracts/generated/api-types.generated.ts';
import { OLLAMA_KEY, type Preset } from './custom-provider-reload';

export type ProviderDraft = {
  name: string;
  baseUrl: string;
  key: string;
  filter: string;
  reachVia: string;
  typed: string;
};

const ollamaBase = (address: string) =>
  `${address.trim().replace(/\/+$/, '').replace(/\/v1$/, '')}/v1`;

function providerInput(draft: ProviderDraft, ollama: boolean): CustomProviderInput {
  const fields: CustomProviderInput = ollama
    ? {
        name: draft.name.trim(),
        baseUrl: ollamaBase(draft.baseUrl),
        key: OLLAMA_KEY,
        filter: '',
        reachVia: draft.reachVia.trim(),
      }
    : {
        name: draft.name.trim(),
        baseUrl: draft.baseUrl.trim(),
        key: draft.key.trim(),
        filter: draft.filter,
        reachVia: draft.reachVia.trim(),
      };
  if (draft.typed.trim()) fields.models = draft.typed.split(/[\s,]+/).filter(Boolean);
  return fields;
}

export function useProviderDraft(preset: Preset) {
  const ollama = preset === 'ollama';
  const [draft, setDraft] = useState<ProviderDraft>(() => ({
    name: ollama ? 'Ollama' : '',
    baseUrl: '',
    key: '',
    filter: '',
    reachVia: '',
    typed: '',
  }));
  const change = (next: Partial<ProviderDraft>) => setDraft((now) => ({ ...now, ...next }));
  const ready = !!draft.name.trim() && !!draft.baseUrl.trim() && (ollama || !!draft.key.trim());
  return { ollama, draft, change, ready, body: () => providerInput(draft, ollama) };
}
