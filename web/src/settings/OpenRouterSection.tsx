import { useState } from 'react';
import { removeOpenRouterKey, type OpenRouterSettings } from '@/data';
import { useSettingsNavigation } from '@/routes';
import { KeyForm } from './OpenRouterKeyForm';
import { OpenRouterKeyActions } from './OpenRouterKeyActions';
import { RemoveOpenRouterKeyDialog } from './RemoveOpenRouterKeyDialog';
import {
  useOpenRouter,
  type OpenRouterAction as Action,
  type OpenRouterApply as Apply,
} from './use-openrouter';
import { InlineError, Row, StatusDot, quietButton, type Tone } from '@/forms';
import { StorageNotice, UsingHouseholdKey } from '@/forms';

export function OpenRouterRows() {
  const { data, query, action, apply } = useOpenRouter();
  const problem = action.error ?? (query.error ? query.error.message : null);
  return (
    <>
      {data ? (
        <KeyRows data={data} action={action} apply={apply} />
      ) : query.isPending ? (
        <Row label="OpenRouter" help="Checking…" />
      ) : (
        <Row label="Couldn’t load your OpenRouter settings">
          <button type="button" className={quietButton} onClick={() => void query.refetch()}>
            Try again
          </button>
        </Row>
      )}
      <InlineError message={problem} className="px-4 pb-3" />
    </>
  );
}

function keyStatus(data: OpenRouterSettings): string {
  if (!data.connected)
    return 'Pay per use for Claude, Gemini, Grok and more, from your own OpenRouter key. Only your requests use it.';
  if (!data.readable) return 'Your saved key can’t be read. Remove it and add it again.';
  return `Key ending ${data.last4 ?? '····'}. Only your requests use it.`;
}

function keyTone(data: OpenRouterSettings): Tone {
  if (!data.connected) return data.usingHouseholdKey ? 'online' : 'off';
  return data.readable ? 'online' : 'attention';
}

function KeyRows({
  data,
  action,
  apply,
}: {
  data: OpenRouterSettings;
  action: Action;
  apply: Apply;
}) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const busy = !!action.pending;
  const nav = useSettingsNavigation();
  return (
    <>
      <Row
        label={
          <span className="flex items-center gap-2">
            <StatusDot tone={keyTone(data)} />
            OpenRouter
          </span>
        }
        help={keyStatus(data)}
      >
        {!editing && (
          <OpenRouterKeyActions
            data={data}
            action={action}
            apply={apply}
            onEdit={() => setEditing(true)}
            onRemove={() => setRemoving(true)}
          />
        )}
      </Row>
      {data.usingHouseholdKey && !data.connected && !editing && (
        <UsingHouseholdKey
          what="OpenRouter key"
          disabled={busy || !data.storage}
          onAddOwn={() => setEditing(true)}
        />
      )}
      {editing && (
        <KeyForm
          replacing={data.connected}
          action={action}
          apply={apply}
          onDone={() => setEditing(false)}
        />
      )}
      {data.connected && (
        <Row
          label="Spend and monthly limit"
          help="Set or change the limit where all spending is managed."
        >
          <button type="button" className={quietButton} onClick={() => nav.show('usage')}>
            Open Usage &amp; limits
          </button>
        </Row>
      )}
      <StorageNotice available={data.storage} className="px-4 py-3" />
      <RemoveOpenRouterKeyDialog
        open={removing}
        onOpenChange={setRemoving}
        onRemove={() => void action.run('remove', () => apply(removeOpenRouterKey))}
      />
    </>
  );
}
