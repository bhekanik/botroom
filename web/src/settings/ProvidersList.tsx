import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Group, Help, InlineError, Row, SectionHeading, groupAction, quietButton } from '@/forms';
import { useAction } from '@/forms';
import { ChatGPTRows } from './ChatGPTRows';
import { OpenRouterRows } from './OpenRouterSection';
import {
  AddProviderForm,
  CustomProviderRows,
  useCustomReload,
  type Preset,
} from './CustomProvidersSection';
import { customProvidersQuery } from './settings-queries';

export function ProvidersList() {
  const query = useQuery(customProvidersQuery);
  const action = useAction();
  const reload = useCustomReload();
  const [adding, setAdding] = useState<'choose' | Preset | null>(null);
  const data = query.data;
  const mine = data?.providers.filter((provider) => provider.mine).length ?? 0;
  const problem = action.error ?? (query.error ? query.error.message : null);
  return (
    <div className="flex flex-col gap-2">
      <SectionHeading
        title="Your providers"
        help="Where your bots get their models. Your messages go only to the providers you add here."
      />
      <Group
        action={
          data && mine < data.limit && !adding ? (
            <button type="button" className={groupAction} onClick={() => setAdding('choose')}>
              Add provider
            </button>
          ) : undefined
        }
      >
        <ChatGPTRows />
        <OpenRouterRows />
        {query.isError && (
          <Row label="Couldn’t load your other providers">
            <button type="button" className={quietButton} onClick={() => void query.refetch()}>
              Try again
            </button>
          </Row>
        )}
        {data?.providers.map((provider) => (
          <CustomProviderRows
            key={provider.id}
            provider={provider}
            action={action}
            reload={reload}
          />
        ))}
        {adding === 'choose' && (
          <Row
            label="What do you want to add?"
            help="Ollama runs models on a computer you control. Any other service that speaks the OpenAI chat format is an OpenAI-compatible provider."
          >
            <button type="button" className={quietButton} onClick={() => setAdding('ollama')}>
              Ollama on a computer
            </button>
            <button type="button" className={quietButton} onClick={() => setAdding('compatible')}>
              OpenAI-compatible
            </button>
            <button type="button" className={quietButton} onClick={() => setAdding(null)}>
              Cancel
            </button>
          </Row>
        )}
        {adding && adding !== 'choose' && (
          <AddProviderForm
            preset={adding}
            action={action}
            onDone={async (saved) => {
              setAdding(null);
              if (saved) await reload();
            }}
          />
        )}
        <InlineError message={problem} className="px-4 pb-3" />
      </Group>
      <Help>
        Your messages to a bot on an OpenRouter model go to OpenRouter and that model’s provider. A
        bot on an Ollama or OpenAI-compatible provider sends them only to the address you gave.
      </Help>
    </div>
  );
}
