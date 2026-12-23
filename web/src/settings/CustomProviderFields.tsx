import { useId } from 'react';
import { focusOnMount } from '@/forms';
import type { ProviderDraft } from './custom-provider-draft';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';

export function ProviderFields({
  draft,
  ollama,
  needsModels,
  onChange,
}: {
  draft: ProviderDraft;
  ollama: boolean;
  needsModels: boolean;
  onChange: (change: Partial<ProviderDraft>) => void;
}) {
  const ids = { name: useId(), url: useId(), key: useId(), typed: useId() };
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.name}>Name</Label>
        <Input
          id={ids.name}
          autoComplete="off"
          maxLength={40}
          placeholder={ollama ? 'Ollama' : 'Home gateway'}
          value={draft.name}
          onChange={(event) => onChange({ name: event.target.value })}
          ref={focusOnMount}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ids.url}>
          {ollama ? 'Address of the computer running Ollama' : 'Base URL'}
        </Label>
        <Input
          id={ids.url}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          maxLength={500}
          placeholder={ollama ? 'https://ollama.example.com' : 'https://ai.example.com/v1'}
          value={draft.baseUrl}
          onChange={(event) => onChange({ baseUrl: event.target.value })}
        />
      </div>
      {!ollama && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ids.key}>API key</Label>
          <Input
            id={ids.key}
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={500}
            value={draft.key}
            onChange={(event) => onChange({ key: event.target.value })}
            className="font-mono text-sm"
          />
        </div>
      )}
      {needsModels && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ids.typed}>Model ids</Label>
          <Input
            id={ids.typed}
            autoComplete="off"
            spellCheck={false}
            placeholder="model-one, model-two"
            value={draft.typed}
            onChange={(event) => onChange({ typed: event.target.value })}
            className="font-mono text-sm"
          />
        </div>
      )}
    </>
  );
}
