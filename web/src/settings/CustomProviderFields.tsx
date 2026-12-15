import { useId } from 'react';
import { cn } from '@/lib';
import { fieldClass, focusOnMount } from '@/forms';
import type { ProviderDraft } from './custom-provider-draft';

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
        <label htmlFor={ids.name} className="text-sm text-muted-foreground">
          Name
        </label>
        <input
          id={ids.name}
          autoComplete="off"
          maxLength={40}
          placeholder={ollama ? 'Ollama' : 'Home gateway'}
          value={draft.name}
          onChange={(event) => onChange({ name: event.target.value })}
          className={fieldClass}
          ref={focusOnMount}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={ids.url} className="text-sm text-muted-foreground">
          {ollama ? 'Address of the computer running Ollama' : 'Base URL'}
        </label>
        <input
          id={ids.url}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          maxLength={500}
          placeholder={ollama ? 'https://ollama.example.com' : 'https://ai.example.com/v1'}
          value={draft.baseUrl}
          onChange={(event) => onChange({ baseUrl: event.target.value })}
          className={fieldClass}
        />
      </div>
      {!ollama && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.key} className="text-sm text-muted-foreground">
            API key
          </label>
          <input
            id={ids.key}
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={500}
            value={draft.key}
            onChange={(event) => onChange({ key: event.target.value })}
            className={cn(fieldClass, 'font-mono text-sm')}
          />
        </div>
      )}
      {needsModels && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.typed} className="text-sm text-muted-foreground">
            Model ids
          </label>
          <input
            id={ids.typed}
            autoComplete="off"
            spellCheck={false}
            placeholder="model-one, model-two"
            value={draft.typed}
            onChange={(event) => onChange({ typed: event.target.value })}
            className={cn(fieldClass, 'font-mono text-sm')}
          />
        </div>
      )}
    </>
  );
}
