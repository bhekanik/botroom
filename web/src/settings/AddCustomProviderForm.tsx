import { useState, type FormEvent } from 'react';
import { cn } from '@/lib';
import { createCustomProvider, testCustomProvider } from '@/data';
import { Help, primaryButton, quietButton } from '@/forms';
import { ProviderAdvanced } from './CustomProviderAdvanced';
import { ProviderFields } from './CustomProviderFields';
import { OllamaSetupHelp } from './OllamaSetupHelp';
import { useProviderDraft } from './custom-provider-draft';
import { type Preset, type Action } from './custom-provider-reload';

export function AddProviderForm({
  preset,
  action,
  onDone,
}: {
  preset: Preset;
  action: Action;
  onDone: (saved: boolean) => void | Promise<void>;
}) {
  const { ollama, draft, change, ready, body } = useProviderDraft(preset);
  const [result, setResult] = useState<string | null>(null);
  const needsModels = !!action.error && /by hand/.test(action.error);
  const test = () =>
    void action.run('test', async () => {
      setResult(null);
      const tested = await testCustomProvider(body());
      setResult(
        `Reached ${tested.url}. It lists ${tested.count} models${tested.models.length !== tested.count ? `; ${tested.models.length} match your filter` : ''}${tested.models.length ? `, like ${tested.models.slice(0, 3).join(', ')}` : ''}.`,
      );
    });
  const save = (event: FormEvent) => {
    event.preventDefault();
    void action
      .run('create', async () => {
        await createCustomProvider(body());
      })
      .then((saved) => {
        if (saved) void onDone(true);
      });
  };
  return (
    <form
      onSubmit={save}
      className="flex flex-col gap-3 px-4 py-3"
      aria-label={ollama ? 'Add Ollama' : 'Add an OpenAI-compatible provider'}
    >
      <ProviderFields draft={draft} ollama={ollama} needsModels={needsModels} onChange={change} />
      <ProviderAdvanced draft={draft} ollama={ollama} onChange={change} />
      {ollama && <OllamaSetupHelp />}
      {result && (
        <p role="status" className="text-sm text-muted-foreground wrap-anywhere">
          {result}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className={cn(quietButton, 'h-9')}
          disabled={!!action.pending || !ready}
          onClick={test}
        >
          {action.pending === 'test' ? 'Testing…' : 'Test connection'}
        </button>
        <button
          type="submit"
          className={cn(primaryButton, 'h-9')}
          disabled={!!action.pending || !ready}
        >
          {action.pending === 'create' ? 'Saving…' : 'Save provider'}
        </button>
        <button
          type="button"
          className={cn(quietButton, 'h-9')}
          disabled={!!action.pending}
          onClick={() => void onDone(false)}
        >
          Cancel
        </button>
      </div>
      <p className="text-sm text-muted-foreground">
        Botroom reads the model list{ollama ? '' : ' with your key'}, then saves the provider.
        Nothing is saved if the test fails.
      </p>
      <Help>
        {ollama
          ? 'A bot on an Ollama model answers only while that computer is online.'
          : 'Botroom doesn’t know what this provider charges, so a bot uses it only when you pick it yourself.'}
      </Help>
    </form>
  );
}
